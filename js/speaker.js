// =============================================================================
// Alinhamento de vozes (calibração) e separação de falantes – 100% no aparelho.
// -----------------------------------------------------------------------------
// Antes da sessão gravamos: (1) o ruído do ambiente, (2) a voz do fisioterapeuta,
// (3) a voz do paciente e (opcional) (4) a do acompanhante.
// De cada amostra extraímos uma "impressão vocal" simples por janela de 1 s:
//   média e desvio dos MFCC 1–12 + frequência fundamental (pitch, em semitons).
// Na gravação, cada janela é atribuída ao perfil mais próximo; se estiver longe de
// TODOS os perfis, é marcada como "ambiente" e o texto correspondente é excluído.
// É uma heurística leve (sem servidor e sem custo). Precisão depende do ambiente;
// o fisioterapeuta pode corrigir o falante de cada trecho na revisão.
// =============================================================================

export const SR = 16000;
const N = 512, HOP = 256, NMEL = 26, NMFCC = 13;
const FPS = SR / HOP; // quadros por segundo (62,5)

let TAB = null;
function tabelas() {
  if (TAB) return TAB;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (N - 1));
  const mel = (f) => 2595 * Math.log10(1 + f / 700);
  const imel = (m) => 700 * (10 ** (m / 2595) - 1);
  const lo = mel(80), hi = mel(7600);
  const pts = Array.from({ length: NMEL + 2 }, (_, i) => imel(lo + ((hi - lo) * i) / (NMEL + 1)));
  const bins = pts.map((f) => Math.floor(((N + 1) * f) / SR));
  const fb = [];
  for (let m = 1; m <= NMEL; m++) {
    const row = new Float64Array(N / 2 + 1);
    for (let k = bins[m - 1]; k < bins[m]; k++) row[k] = (k - bins[m - 1]) / Math.max(1, bins[m] - bins[m - 1]);
    for (let k = bins[m]; k < bins[m + 1]; k++) row[k] = (bins[m + 1] - k) / Math.max(1, bins[m + 1] - bins[m]);
    fb.push(row);
  }
  const dct = [];
  for (let c = 0; c < NMFCC; c++) {
    const row = new Float64Array(NMEL);
    for (let m = 0; m < NMEL; m++) row[m] = Math.cos((Math.PI * c * (m + 0.5)) / NMEL);
    dct.push(row);
  }
  // tabela de bit-reversal e twiddles
  const rev = new Uint32Array(N);
  const bitsN = Math.log2(N);
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bitsN; b++) r |= ((i >> b) & 1) << (bitsN - 1 - b); rev[i] = r; }
  const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = -Math.sin((2 * Math.PI * i) / N); }
  TAB = { win, fb, dct, rev, cos, sin };
  return TAB;
}

export function fft(re, im) {
  const { rev, cos, sin } = tabelas();
  for (let i = 0; i < N; i++) {
    const j = rev[i];
    if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = sin[k * step];
        const a = i + k, b = a + half;
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
      }
    }
  }
}

const pausa = () => new Promise((r) => setTimeout(r, 0));

/** Calcula RMS, MFCC e pitch por quadro (32 ms, passo 16 ms). */
export async function analisarQuadros(pcm, { limiarFala = 0, aoProgresso } = {}) {
  const { win, fb, dct } = tabelas();
  const nf = Math.max(0, Math.floor((pcm.length - N) / HOP) + 1);
  const rms = new Float32Array(nf), mfcc = new Float32Array(nf * NMFCC), f0 = new Float32Array(nf);
  const re = new Float64Array(N), im = new Float64Array(N), pot = new Float64Array(N / 2 + 1), melE = new Float64Array(NMEL);
  const dec = new Float64Array(N / 2);
  for (let f = 0; f < nf; f++) {
    const off = f * HOP;
    let e = 0, prev = off > 0 ? pcm[off - 1] : 0;
    for (let i = 0; i < N; i++) {
      const x = pcm[off + i];
      e += x * x;
      re[i] = (x - 0.97 * prev) * win[i];
      im[i] = 0;
      prev = x;
    }
    rms[f] = Math.sqrt(e / N);
    fft(re, im);
    for (let k = 0; k <= N / 2; k++) pot[k] = re[k] * re[k] + im[k] * im[k];
    for (let m = 0; m < NMEL; m++) {
      let s = 0; const row = fb[m];
      for (let k = 0; k <= N / 2; k++) s += row[k] * pot[k];
      melE[m] = Math.log(s + 1e-10);
    }
    for (let c = 0; c < NMFCC; c++) {
      let s = 0; const row = dct[c];
      for (let m = 0; m < NMEL; m++) s += row[m] * melE[m];
      mfcc[f * NMFCC + c] = s;
    }
    // pitch por autocorrelação (decimado para 8 kHz), só em quadros com fala
    if (rms[f] > limiarFala && f % 2 === 0) {
      let media = 0;
      for (let i = 0; i < N / 2; i++) { dec[i] = (pcm[off + 2 * i] + pcm[off + 2 * i + 1]) / 2; media += dec[i]; }
      media /= N / 2;
      let r0 = 0;
      for (let i = 0; i < N / 2; i++) { dec[i] -= media; r0 += dec[i] * dec[i]; }
      let melhor = 0, lag = 0;
      for (let l = 20; l <= 114; l++) { // 400 Hz .. 70 Hz
        let r = 0;
        for (let i = 0; i < N / 2 - l; i++) r += dec[i] * dec[i + l];
        r /= r0 + 1e-12;
        if (r > melhor) { melhor = r; lag = l; }
      }
      if (melhor > 0.45 && lag) f0[f] = 8000 / lag;
    }
    if (f % 3000 === 0) { aoProgresso?.(f / nf); await pausa(); }
  }
  aoProgresso?.(1);
  return { nf, rms, mfcc, f0 };
}

/** Nível de ruído do ambiente (RMS mediano da amostra de silêncio). */
export function nivelRuido(quadros) {
  const v = Array.from(quadros.rms).sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length * 0.5)] : 0.003;
}

export function limiarDeFala(ruido) {
  return Math.max(0.006, ruido * 2.5);
}

/** Vetores (impressões vocais) por janela. */
export function janelas(q, limiar, { dur = 1.0, passo = 0.5 } = {}) {
  const wf = Math.round(dur * FPS), hf = Math.round(passo * FPS);
  const out = [];
  for (let a = 0; a + wf <= q.nf || (a === 0 && q.nf > 0); a += hf) {
    const b = Math.min(q.nf, a + wf);
    const idx = [];
    for (let f = a; f < b; f++) if (q.rms[f] > limiar) idx.push(f);
    const t0 = (a * HOP) / SR, t1 = (b * HOP + N) / SR;
    const pitches = [];
    for (const f of idx) if (q.f0[f] > 0) pitches.push(12 * Math.log2(q.f0[f] / 100));
    if (idx.length < 0.3 * (b - a) || pitches.length < 3) { out.push({ t0, t1, vec: null }); if (b >= q.nf) break; continue; }
    const vec = new Float64Array(25);
    for (let c = 1; c < NMFCC; c++) {
      let s = 0, s2 = 0;
      for (const f of idx) { const v = q.mfcc[f * NMFCC + c]; s += v; s2 += v * v; }
      const m = s / idx.length;
      vec[c - 1] = m;
      vec[12 + c - 1] = Math.sqrt(Math.max(0, s2 / idx.length - m * m));
    }
    pitches.sort((x, y) => x - y);
    vec[24] = pitches[Math.floor(pitches.length / 2)];
    out.push({ t0, t1, vec });
    if (b >= q.nf) break;
  }
  return out;
}

const PESOS = (() => { const w = new Float64Array(25); for (let i = 0; i < 12; i++) w[i] = 1; for (let i = 12; i < 24; i++) w[i] = 0.5; w[24] = 3; return w; })();

function dist(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s / a.length);
}

/**
 * Monta o modelo de vozes a partir das amostras de calibração.
 * @param {Record<string, Float64Array[]>} amostras  ex.: { fisio:[vec...], paciente:[vec...], acompanhante:[...] }
 */
export function montarModelo(amostras) {
  const todos = Object.values(amostras).flat();
  if (!todos.length) throw new Error('Sem amostras de voz válidas.');
  const D = 25, media = new Float64Array(D), dp = new Float64Array(D);
  for (const v of todos) for (let i = 0; i < D; i++) media[i] += v[i] / todos.length;
  for (const v of todos) for (let i = 0; i < D; i++) dp[i] += (v[i] - media[i]) ** 2 / todos.length;
  for (let i = 0; i < D; i++) dp[i] = Math.sqrt(dp[i]) || 1;
  const z = (v) => { const o = new Float64Array(D); for (let i = 0; i < D; i++) o[i] = ((v[i] - media[i]) / dp[i]) * PESOS[i]; return o; };
  const perfis = {};
  for (const [nome, vecs] of Object.entries(amostras)) {
    if (!vecs.length) continue;
    const zs = vecs.map(z);
    const c = new Float64Array(D);
    for (const v of zs) for (let i = 0; i < D; i++) c[i] += v[i] / zs.length;
    const ds = zs.map((v) => dist(v, c));
    const m = ds.reduce((a, b) => a + b, 0) / ds.length;
    const s = Math.sqrt(ds.reduce((a, b) => a + (b - m) ** 2, 0) / ds.length);
    perfis[nome] = { centro: Array.from(c), dMedia: m, dDp: s, n: vecs.length };
  }
  return { media: Array.from(media), dp: Array.from(dp), perfis };
}

/** Qualidade da separação entre fisioterapeuta e paciente (>= 1,5 boa; < 1 ruim). */
export function qualidadeSeparacao(modelo) {
  const nomes = Object.keys(modelo.perfis);
  if (nomes.length < 2) return { indice: 0, rotulo: 'indisponível' };
  let min = Infinity;
  for (let i = 0; i < nomes.length; i++) for (let j = i + 1; j < nomes.length; j++) {
    const a = modelo.perfis[nomes[i]], b = modelo.perfis[nomes[j]];
    const d = dist(a.centro, b.centro) / ((a.dMedia + b.dMedia) / 2 || 1);
    min = Math.min(min, d);
  }
  const indice = Math.round(min * 100) / 100;
  return { indice, rotulo: indice >= 1.5 ? 'boa' : indice >= 1 ? 'moderada' : 'baixa' };
}

function classificar(jans, modelo, rigor, z) {
  return jans.map((j) => {
    if (!j.vec) return { t0: j.t0, t1: j.t1, falante: 'silencio' };
    const v = z(j.vec);
    let melhor = null, dm = Infinity;
    for (const [nome, p] of Object.entries(modelo.perfis)) {
      const d = dist(v, p.centro);
      if (d < dm) { dm = d; melhor = nome; }
    }
    const p = modelo.perfis[melhor];
    const lim = p.dMedia + rigor * Math.max(p.dDp, 0.15 * p.dMedia);
    return { t0: j.t0, t1: j.t1, falante: dm <= lim ? melhor : 'ambiente', d: dm, zv: v };
  });
}

/**
 * Atribui cada janela da gravação a um falante (ou "ambiente").
 * rigor: k desvios aceitos (2=rígido, 4=tolerante).
 * adaptar: 2º passe – recalcula o centro de cada voz com as janelas da própria sessão em que o
 * app teve alta certeza, ajustando os perfis da calibração à acústica real da sala.
 */
export function atribuirJanelas(jans, modelo, rigor = 3, { adaptar = true } = {}) {
  const D = 25;
  const z = (v) => { const o = new Float64Array(D); for (let i = 0; i < D; i++) o[i] = ((v[i] - modelo.media[i]) / modelo.dp[i]) * PESOS[i]; return o; };
  let rot = classificar(jans, modelo, rigor, z);
  if (adaptar) {
    const perfis = {};
    for (const [nome, p] of Object.entries(modelo.perfis)) {
      const conf = rot.filter((r) => r.falante === nome && r.d <= p.dMedia).map((r) => r.zv);
      if (conf.length < 6) { perfis[nome] = p; continue; }
      const c = p.centro.map((x, i) => 0.6 * x + 0.4 * (conf.reduce((s, v) => s + v[i], 0) / conf.length));
      perfis[nome] = { ...p, centro: c };
    }
    rot = classificar(jans, { ...modelo, perfis }, rigor, z);
  }
  rot = rot.map(({ zv, ...r }) => r);
  // suavização (maioria em vizinhança de 3 janelas com fala)
  return rot.map((r, i) => {
    if (r.falante === 'silencio') return r;
    const viz = [rot[i - 1], r, rot[i + 1]].filter((x) => x && x.falante !== 'silencio').map((x) => x.falante);
    const cont = {};
    for (const f of viz) cont[f] = (cont[f] || 0) + 1;
    const [top, n] = Object.entries(cont).sort((a, b) => b[1] - a[1])[0];
    return n >= 2 ? { ...r, falante: top } : r;
  });
}

/** Rotula os trechos transcritos (timestamps do Whisper) pelo voto das janelas sobrepostas. */
export function rotularSegmentos(chunks, jRot, { portao = false } = {}) {
  return chunks.map((c) => {
    const inicio = c.inicio ?? 0;
    const fim = c.fim ?? inicio + 5;
    const texto = c.texto;
    if (!jRot) return { inicio, fim, texto, falante: 'nao_identificado' };
    const votos = {};
    for (const j of jRot) {
      const sob = Math.min(fim, j.t1) - Math.max(inicio, j.t0);
      if (sob <= 0 || j.falante === 'silencio') continue;
      votos[j.falante] = (votos[j.falante] || 0) + sob;
    }
    const ord = Object.entries(votos).sort((a, b) => b[1] - a[1]);
    // Com o portão de vozes ligado, texto sem voz da sessão por baixo é descartado (ruído/alucinação).
    if (!ord.length) return { inicio, fim, texto, falante: portao ? 'ambiente' : 'nao_identificado', votos };
    return { inicio, fim, texto, falante: ord[0][0], votos };
  });
}

/** Atalho: impressões vocais de uma amostra de calibração. */
export async function amostraDeVoz(pcm, ruido) {
  const lim = limiarDeFala(ruido);
  const q = await analisarQuadros(pcm, { limiarFala: lim });
  const js = janelas(q, lim, { dur: 1.0, passo: 0.25 }).filter((j) => j.vec);
  return { vetores: js.map((j) => Array.from(j.vec)), segundosFala: js.length * 0.25 };
}
