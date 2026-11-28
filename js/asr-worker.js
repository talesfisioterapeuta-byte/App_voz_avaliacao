// Web Worker de transcrição: Whisper (OpenAI, código aberto) rodando NO APARELHO via
// Transformers.js. Sem custo por uso, sem créditos e sem enviar áudio a servidores.
// O modelo é baixado uma vez (Hugging Face) e fica em cache no navegador.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.0.2';

env.allowLocalModels = false;
env.useBrowserCache = true;

let asr = null;
let chaveAtual = '';

async function carregar(modelo, dispositivo) {
  const chave = modelo + '|' + dispositivo;
  if (asr && chave === chaveAtual) return;
  const opts = {
    device: dispositivo === 'webgpu' ? 'webgpu' : 'wasm',
    dtype: dispositivo === 'webgpu' ? 'fp32' : 'q8',
    progress_callback: (p) => {
      if (p.status === 'progress') postMessage({ tipo: 'download', arquivo: p.file, progresso: p.progress ?? 0 });
    },
  };
  asr = await pipeline('automatic-speech-recognition', modelo, opts);
  chaveAtual = chave;
}

// Divide o áudio em blocos <= 28 s, cortando no ponto mais silencioso dos últimos 8 s.
function blocos(audio, sr = 16000) {
  const max = 28 * sr, busca = 8 * sr, passo = Math.round(0.05 * sr);
  const out = [];
  let ini = 0;
  while (ini < audio.length) {
    let fim = Math.min(audio.length, ini + max);
    if (fim < audio.length) {
      let melhor = fim, menor = Infinity;
      for (let p = fim - busca; p + passo <= fim; p += passo) {
        let e = 0;
        for (let i = p; i < p + passo; i++) e += audio[i] * audio[i];
        if (e < menor) { menor = e; melhor = p + Math.floor(passo / 2); }
      }
      fim = melhor;
    }
    out.push([ini, fim]);
    ini = fim;
  }
  return out;
}

self.onmessage = async (e) => {
  const { tipo, audio, modelo, dispositivo } = e.data;
  if (tipo !== 'transcrever') return;
  try {
    postMessage({ tipo: 'etapa', msg: 'Carregando modelo de transcrição…' });
    await carregar(modelo, dispositivo);
    const partes = blocos(audio);
    const chunks = [];
    for (let k = 0; k < partes.length; k++) {
      const [a, b] = partes[k];
      postMessage({ tipo: 'transcricao', progresso: k / partes.length, parte: k + 1, total: partes.length });
      const trecho = audio.subarray(a, b);
      if (trecho.length < 16000 * 0.3) continue;
      const saida = await asr(trecho, { language: 'portuguese', task: 'transcribe', return_timestamps: true });
      const t0 = a / 16000;
      const cs = saida.chunks?.length ? saida.chunks : [{ timestamp: [0, (b - a) / 16000], text: saida.text }];
      for (const c of cs) {
        const texto = (c.text || '').trim();
        if (!texto) continue;
        const [i, f] = c.timestamp || [0, null];
        chunks.push({ inicio: t0 + (i ?? 0), fim: t0 + (f ?? (b - a) / 16000), texto });
      }
    }
    postMessage({ tipo: 'resultado', chunks });
  } catch (err) {
    postMessage({ tipo: 'erro', msg: String(err?.message || err) });
  }
};
