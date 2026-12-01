// Service worker: permite abrir o app sem internet (o modelo Whisper é cacheado pela própria biblioteca).
const CACHE = 'fisiovoz-v1.4.0';
const ARQUIVOS = [
  './', 'index.html', 'manifest.webmanifest', 'css/styles.css', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
  'js/app.js', 'js/schema.js', 'js/db.js', 'js/audio.js', 'js/speaker.js', 'js/nlp.js',
  'js/research.js', 'js/denoise.js', 'js/patologias.js', 'js/fila.js', 'js/qualidade.js', 'js/vendor/qrcode.js', 'js/export.js', 'js/sync.js', 'js/exemplo.js', 'js/asr-worker.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('fisiovoz-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Bibliotecas de CDN: cache após o primeiro uso.
  if (url.hostname === 'cdn.jsdelivr.net') {
    e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  if (url.origin !== location.origin) return;
  // Arquivos do app: rede primeiro (recebe atualizações), cache se offline.
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, r.clone())); return r; }).catch(() => caches.match(e.request)));
});
