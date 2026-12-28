// Keeps the app available offline. Change VERSION whenever you change any file.
const VERSION = 'v7', APP = 'aot-app-' + VERSION, LIB = 'aot-lib-3.8.1';
const FILES = ['./', 'index.html', 'app.js', 'engine.js', 'quran.js', 'record.js', 'worker.js', 'recorder.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(APP).then(c => Promise.all(FILES.map(async f => { // one missing file must not block the whole app
  try { const r = await fetch(new Request(f, { cache: 'reload' })); if (r.ok) await c.put(f, r); } catch {}
}))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('aot-') && k !== APP && k !== LIB).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// These headers let the models use several processor cores; GitHub Pages cannot set them itself.
// Safari and every iPhone browser have a bug that breaks background workers with these headers, so they run without them.
const WEBKIT = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent));
function isolate(r) {
  if (WEBKIT) return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.origin === location.origin) e.respondWith((async () => isolate(await (await caches.open(APP)).match(e.request, { ignoreSearch: true }) || await fetch(e.request)))());
  else if (u.hostname === 'cdn.jsdelivr.net') e.respondWith((async () => {
    const c = await caches.open(LIB), hit = await c.match(u.href); if (hit) return hit;
    const r = await fetch(u.href, { mode: 'cors', credentials: 'omit' }); if (r.ok) await c.put(u.href, r.clone()); return r;
  })());
});
