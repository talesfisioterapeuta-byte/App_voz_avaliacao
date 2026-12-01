// Captura de áudio pelo microfone do celular e conversão para PCM 16 kHz mono.
export const RESTRICOES_AUDIO = {
  audio: {
    channelCount: 1,
    echoCancellation: true, // reduz eco da sala
    noiseSuppression: true, // reduz ruído contínuo (ar-condicionado, monitores)
    autoGainControl: true,
  },
};

function mimeSuportado() {
  const tipos = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  for (const t of tipos) if (window.MediaRecorder?.isTypeSupported?.(t)) return t;
  return '';
}

export class Gravador {
  constructor() { this.partes = []; this.estado = 'parado'; this.inicio = 0; this.acumulado = 0; }

  async iniciar({ aoNivel } = {}) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador não permite gravar áudio. Use Chrome (Android) ou Safari (iOS) atualizados, em HTTPS.');
    this.stream = await navigator.mediaDevices.getUserMedia(RESTRICOES_AUDIO);
    const mimeType = mimeSuportado();
    this.rec = new MediaRecorder(this.stream, mimeType ? { mimeType } : undefined);
    this.partes = [];
    this.rec.ondataavailable = (e) => e.data.size && this.partes.push(e.data);
    this.rec.start(1000);
    this.estado = 'gravando';
    this.inicio = performance.now();
    this.acumulado = 0;
    // medidor de nível
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analisador = this.ctx.createAnalyser();
    this.analisador.fftSize = 1024;
    src.connect(this.analisador);
    const buf = new Float32Array(this.analisador.fftSize);
    const loop = () => {
      if (this.estado === 'parado') return;
      this.analisador.getFloatTimeDomainData(buf);
      let s = 0; for (const x of buf) s += x * x;
      aoNivel?.(Math.sqrt(s / buf.length));
      this.raf = requestAnimationFrame(loop);
    };
    loop();
    try { this.wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* opcional */ }
  }

  get segundos() {
    return (this.acumulado + (this.estado === 'gravando' ? performance.now() - this.inicio : 0)) / 1000;
  }

  pausar() {
    if (this.estado !== 'gravando') return;
    this.rec.pause(); this.acumulado += performance.now() - this.inicio; this.estado = 'pausado';
  }

  retomar() {
    if (this.estado !== 'pausado') return;
    this.rec.resume(); this.inicio = performance.now(); this.estado = 'gravando';
  }

  parar() {
    return new Promise((resolve) => {
      if (!this.rec || this.rec.state === 'inactive') return resolve(null);
      if (this.estado === 'gravando') this.acumulado += performance.now() - this.inicio;
      this.rec.onstop = () => {
        const blob = new Blob(this.partes, { type: this.rec.mimeType || 'audio/webm' });
        this.liberar();
        resolve(blob);
      };
      this.estado = 'parado';
      this.rec.stop();
    });
  }

  liberar() {
    this.estado = 'parado';
    cancelAnimationFrame(this.raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close().catch(() => {});
    this.wakeLock?.release?.().catch(() => {});
  }
}

/** Grava por N segundos (calibração). */
export async function gravarPor(segundos, { aoNivel, aoTique } = {}) {
  const g = new Gravador();
  await g.iniciar({ aoNivel });
  await new Promise((resolve) => {
    const t = setInterval(() => {
      aoTique?.(Math.max(0, segundos - g.segundos));
      if (g.segundos >= segundos) { clearInterval(t); resolve(); }
    }, 200);
  });
  return g.parar();
}

/** Decodifica qualquer áudio suportado pelo navegador e converte para Float32 16 kHz mono. */
export async function blobParaPCM16k(blob) {
  const ab = await blob.arrayBuffer();
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  let buf;
  try { buf = await ctx.decodeAudioData(ab); } finally { ctx.close().catch(() => {}); }
  const len = Math.max(1, Math.ceil(buf.duration * 16000));
  const off = new OfflineAudioContext(1, len, 16000);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  const r = await off.startRendering();
  return r.getChannelData(0).slice();
}
