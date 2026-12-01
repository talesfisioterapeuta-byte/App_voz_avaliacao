// =============================================================================
// Sala barulhenta: redução de ruído + "portão de vozes"
// -----------------------------------------------------------------------------
// 1) PERFIL DO RUÍDO – na calibração (1º teste) gravamos o barulho normal da sala
//    sem ninguém falar. Guardamos a energia média de cada faixa de frequência.
// 2) SUBTRAÇÃO ESPECTRAL – em toda a gravação (e nas amostras de voz) removemos,
//    faixa a faixa, a energia daquele ruído (ar-condicionado, monitores, ventilador,
//    burburinho constante) e cortamos o que está fora da faixa da voz (80–7000 Hz).
// 3) PORTÃO DE VOZES – depois de identificar quem fala em cada janela, montamos
//    um áudio só com os trechos do fisioterapeuta e do paciente (e acompanhante,
//    se calibrado). É ESSE áudio que vai para a transcrição: vozes estranhas à
//    sessão não chegam ao Whisper. Os tempos são remapeados para o áudio original.
// Tudo roda no aparelho, sem custo.
// =============================================================================
import { fft, SR } from './speaker.js';

const N = 512, H = 256, NB = N / 2 + 1;
const HANN = (() => { const w = new Float64Array(N); for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); return w; })();
const pausa = () => new Promise((r) => setTimeout(r, 0));

/** Energia média por faixa de frequência do ruído da sala (amostra sem fala). */
export function perfilRuido(pcm) {
  const perfil = new Float64Array(NB);
  const re = new Float64Array(N), im = new Float64Array(N);
  let n = 0;
  for (let off = 0; off + N <= pcm.length; off += H) {
    for (let i = 0; i < N; i++) { re[i] = pcm[off + i] * HANN[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < NB; k++) perfil[k] += re[k] * re[k] + im[k] * im[k];
    n++;
  }
  for (let k = 0; k < NB; k++) perfil[k] /= Math.max(1, n);
  return Array.from(perfil);
}

/**
 * Remove o ruído estacionário da sala e limita à faixa de voz.
 * alfa: sobre-subtração (2 = agressivo, bom para sala barulhenta); piso: ganho mínimo (evita "ruído musical").
 */
export async function reduzirRuido(pcm, perfil, { alfa = 2.0, piso = 0.06, fMin = 80, fMax = 7000, aoProgresso } = {}) {
  const out = new Float32Array(pcm.length);
  const re = new Float64Array(N), im = new Float64Array(N);
  const gAnt = new Float64Array(NB).fill(1);
  const kMin = Math.floor((fMin * N) / SR), kMax = Math.ceil((fMax * N) / SR);
  const total = Math.max(1, Math.floor((pcm.length - N) / H) + 1);
  let quadro = 0;
  for (let off = 0; off + N <= pcm.length; off += H, quadro++) {
    for (let i = 0; i < N; i++) { re[i] = pcm[off + i] * HANN[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < NB; k++) {
      let g;
      if (k < kMin || k > kMax) g = 0;
      else {
        const p = re[k] * re[k] + im[k] * im[k] + 1e-12;
        g = Math.max(piso, 1 - (alfa * (perfil ? perfil[k] : 0)) / p);
        g = 0.55 * g + 0.45 * gAnt[k]; // suavização temporal
      }
      gAnt[k] = g;
      re[k] *= g; im[k] *= g;
      if (k > 0 && k < N / 2) { re[N - k] *= g; im[N - k] *= g; }
    }
    // IFFT por conjugação
    for (let i = 0; i < N; i++) im[i] = -im[i];
    fft(re, im);
    for (let i = 0; i < N; i++) out[off + i] += re[i] / N; // Hann periódica com 50% de sobreposição soma 1
    if (quadro % 4000 === 0) { aoProgresso?.(quadro / total); await pausa(); }
  }
  aoProgresso?.(1);
  return out;
}

/** Relação voz/ruído (dB) de uma amostra de voz, dado o RMS do ruído. */
export function relacaoVozRuido(pcm, ruidoRms) {
  const q = [];
  for (let off = 0; off + N <= pcm.length; off += H) {
    let e = 0;
    for (let i = 0; i < N; i++) e += pcm[off + i] ** 2;
    q.push(Math.sqrt(e / N));
  }
  q.sort((a, b) => b - a);
  const top = q.slice(0, Math.max(1, Math.floor(q.length * 0.3))); // 30% mais fortes = fala
  const fala = top.reduce((a, b) => a + b, 0) / top.length;
  return Math.round(20 * Math.log10((fala + 1e-9) / (ruidoRms + 1e-9)));
}

export function rotuloVozRuido(db) {
  if (db >= 15) return { rotulo: 'boa', cls: 'ok' };
  if (db >= 8) return { rotulo: 'aceitável', cls: 'aviso' };
  return { rotulo: 'ruim – aproxime o celular de quem fala', cls: 'erro' };
}

const ALVOS = new Set(['fisio', 'paciente', 'acompanhante']);

/** Intervalos de tempo em que fala alguém da sessão (fisio/paciente/acompanhante). */
export function intervalosDaSessao(jRot, { margem = 0.3, juntar = 0.6 } = {}) {
  const iv = jRot.filter((j) => ALVOS.has(j.falante)).map((j) => [Math.max(0, j.t0 - margem), j.t1 + margem]);
  iv.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [a, b] of iv) {
    const u = out[out.length - 1];
    if (u && a <= u[1] + juntar) u[1] = Math.max(u[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * Monta o áudio "só da sessão": concatena os intervalos (com 0,4 s de silêncio entre eles e
 * transições suaves) e devolve o mapa para converter os tempos de volta ao áudio original.
 */
export function compactar(pcm, intervalos, { gap = 0.4, fade = 0.03 } = {}) {
  const g = Math.round(gap * SR), f = Math.round(fade * SR);
  const partes = intervalos
    .map(([a, b]) => [Math.max(0, Math.round(a * SR)), Math.min(pcm.length, Math.round(b * SR))])
    .filter(([a, b]) => b - a > 0.2 * SR);
  const total = partes.reduce((s, [a, b]) => s + (b - a) + g, 0);
  const audio = new Float32Array(Math.max(1, total));
  const mapa = [];
  let pos = 0;
  for (const [a, b] of partes) {
    const len = b - a;
    for (let i = 0; i < len; i++) {
      const amp = Math.min(1, i / f, (len - 1 - i) / f);
      audio[pos + i] = pcm[a + i] * Math.max(0, amp);
    }
    mapa.push({ comp: pos / SR, orig: a / SR, dur: len / SR });
    pos += len + g;
  }
  return { audio, mapa, segundosMantidos: partes.reduce((s, [a, b]) => s + (b - a), 0) / SR };
}

/** Converte um tempo do áudio compactado para o tempo do áudio original. */
export function tempoOriginal(t, mapa) {
  if (t == null || !mapa?.length) return t;
  let m = mapa[0];
  for (const x of mapa) { if (x.comp <= t + 1e-6) m = x; else break; }
  return m.orig + Math.min(Math.max(0, t - m.comp), m.dur);
}
