// Sinais sintéticos para testes de áudio (vozes = pulsos glotais + formantes).
import { SR } from '../js/speaker.js';

export function rng(seed) { let s = seed; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// Gera uma voz sintética: trem de pulsos com jitter de pitch, filtrado por 3 ressonadores (formantes).
export function voz(seg, { f0, formantes, amp = 0.2, seed = 1 }) {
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
export function ruido(seg, amp = 0.002, seed = 9) { const n = Math.round(seg * SR), o = new Float32Array(n), r = rng(seed); for (let i = 0; i < n; i++) o[i] = amp * (r() - 0.5); return o; }
export function concat(...xs) { const n = xs.reduce((a, x) => a + x.length, 0), o = new Float32Array(n); let k = 0; for (const x of xs) { o.set(x, k); k += x.length; } return o; }

export const FISIO = { f0: 115, formantes: [[600, 90], [1100, 110], [2500, 160]] };
export const PAC = { f0: 215, formantes: [[850, 100], [1700, 120], [2900, 180]] };
export const OUTRO = { f0: 160, formantes: [[350, 60], [2300, 90], [3400, 200]] };
export function somar(...xs) { const n = Math.max(...xs.map((x) => x.length)), o = new Float32Array(n); for (const x of xs) for (let i = 0; i < x.length; i++) o[i] += x[i]; return o; }
export function zumbido(seg, amp = 0.01) { const n = Math.round(seg * SR), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = amp * Math.sin(2 * Math.PI * 60 * i / SR); return o; }
