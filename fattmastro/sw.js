/* Uso senza rete. Con la rete si prende sempre la versione nuova; senza, quella salvata.
   Tocca solo le cache con il proprio nome: sullo stesso indirizzo ci sono altre app. */
const NOME = 'fattmastro-2';
const FILE = ['./', 'index.html', 'style.css', 'app.js', 'scheda.js', 'lingue.js', 'esempio.js', 'archivio.js', 'ai.js', 'manifest.json', 'icona.svg', 'icona-180.png', 'icona-192.png', 'icona-512.png', 'lib/qrcode.min.js',
  'font/barlow-latin-400-normal.woff2', 'font/barlow-latin-600-normal.woff2', 'font/barlow-latin-ext-400-normal.woff2', 'font/barlow-latin-ext-600-normal.woff2', 'font/barlow-semi-condensed-latin-700-normal.woff2', 'font/barlow-semi-condensed-latin-ext-700-normal.woff2'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(NOME).then((c) => c.addAll(FILE.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('fattmastro-') && x !== NOME).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const salvata = () => caches.match(e.request, { ignoreSearch: true, cacheName: NOME }).then((r) => r || (e.request.mode === 'navigate' ? caches.match('index.html', { cacheName: NOME }) : undefined));
    const rete = fetch(e.request, { cache: 'no-cache' }).then((r) => {
      if (r.ok) { const copia = r.clone(); e.waitUntil(caches.open(NOME).then((c) => c.put(e.request, copia)).catch(() => {})); }
      return r;
    });
    rete.catch(() => {});
    const attesa = new Promise((ok) => setTimeout(ok, 3500));
    try { const r = await Promise.race([rete, attesa.then(salvata)]); if (r) return r; return await rete; } catch { return (await salvata()) || Response.error(); }
  })());
});
