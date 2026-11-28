// Teste da separação de vozes com "vozes" sintéticas (fonte glotal + formantes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analisarQuadros, nivelRuido, limiarDeFala, janelas, montarModelo, qualidadeSeparacao, atribuirJanelas, rotularSegmentos, amostraDeVoz, SR } from '../js/speaker.js';

function rng(seed) { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// Gera uma voz sintética: trem de pulsos com jitter de pitch, filtrado por 3 ressonadores (formantes).
function voz(seg, { f0, formantes, amp = 0.2, seed = 1 }) {
  const n = Math.round(seg * SR), out = new Float32Array(n), r = rng(seed);
  let fase = 0;
  const filtros = formantes.map(([f, bw]) => {
    const R = Math.exp(-Math.PI * bw / SR), th = 2 * Math.PI * f / SR;
    return { a1: 2 * R * Math.cos(th), a2: -R * R, y1: 0, y2: 0 };
  });
  for (let i = 0; i < n; i++) {
    const vib = f0 * (1 + 0.04 * Math.sin(2 * Math.PI * 4 * i / SR) + 0.01 * (r() - 0.5));
    fase += vib / SR;
    let x = 0;
    if (fase >= 1) { fase -= 1; x = 1; }
    x += 0.02 * (r() - 0.5);
    let y = 0;
    for (const f of filtros) { const v = x + f.a1 * f.y1 + f.a2 * f.y2; f.y2 = f.y1; f.y1 = v; y += v; }
    const env = 0.6 + 0.4 * Math.sin(2 * Math.PI * 3 * i / SR) ** 2; // "sílabas"
    out[i] = y * amp * env * 0.05;
  }
  return out;
}
function ruido(seg, amp = 0.002, seed = 9) { const n = Math.round(seg * SR), o = new Float32Array(n), r = rng(seed); for (let i = 0; i < n; i++) o[i] = amp * (r() - 0.5); return o; }
function concat(...xs) { const n = xs.reduce((a, x) => a + x.length, 0), o = new Float32Array(n); let k = 0; for (const x of xs) { o.set(x, k); k += x.length; } return o; }

const FISIO = { f0: 115, formantes: [[600, 90], [1100, 110], [2500, 160]] };
const PAC = { f0: 215, formantes: [[850, 100], [1700, 120], [2900, 180]] };
const OUTRO = { f0: 160, formantes: [[350, 60], [2300, 90], [3400, 200]] };

test('calibração separa fisioterapeuta, paciente e marca voz estranha como ambiente', async () => {
  const qr = await analisarQuadros(ruido(3));
  const nr = nivelRuido(qr);
  const aF = await amostraDeVoz(voz(10, { ...FISIO, seed: 2 }), nr);
  const aP = await amostraDeVoz(voz(10, { ...PAC, seed: 3 }), nr);
  assert.ok(aF.vetores.length > 20 && aP.vetores.length > 20);
  const modelo = montarModelo({ fisio: aF.vetores, paciente: aP.vetores });
  const q = qualidadeSeparacao(modelo);
  assert.notEqual(q.rotulo, 'baixa');

  // sessão: 6 s fisio, 2 s silêncio, 6 s paciente, 2 s silêncio, 6 s outra pessoa
  const sessao = concat(voz(6, { ...FISIO, seed: 11 }), ruido(2), voz(6, { ...PAC, seed: 12 }), ruido(2), voz(6, { ...OUTRO, seed: 13 }));
  const lim = limiarDeFala(nr);
  const qs = await analisarQuadros(sessao, { limiarFala: lim });
  const jr = atribuirJanelas(janelas(qs, lim), modelo, 3);
  const segs = rotularSegmentos([
    { inicio: 0.5, fim: 5.5, texto: 'fala do fisio' },
    { inicio: 8.5, fim: 13.5, texto: 'fala do paciente' },
    { inicio: 16.5, fim: 21.5, texto: 'fala de outra pessoa' },
  ], jr);
  assert.equal(segs[0].falante, 'fisio');
  assert.equal(segs[1].falante, 'paciente');
  assert.equal(segs[2].falante, 'ambiente');
});

test('sem calibração, todos os trechos ficam como não identificados', () => {
  const s = rotularSegmentos([{ inicio: 0, fim: 2, texto: 'x' }], null);
  assert.equal(s[0].falante, 'nao_identificado');
});
