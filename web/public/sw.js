// Keeps the program and the dish pictures on the device, so the till opens and sells without internet.
const SHELL = 'shell-3', PICS = 'pics-1';
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/logo.webp', '/symbol.webp', '/logo-print.png'].map((x) => new Request(x, { cache: 'reload' }))))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== SHELL && x !== PICS).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/') || u.pathname.startsWith('/hook/') || u.pathname.startsWith('/r/') || u.pathname.startsWith('/shop/') || u.pathname.endsWith('.apk') || /^\/(order|t)(\/|$)/.test(u.pathname)) return;
  if (e.request.mode === 'navigate') {
    // The newest page first. The last good one when there is no internet, or when it takes too long.
    e.respondWith((async () => {
      const c = await caches.open(SHELL), old = await c.match('/');
      try { const r = await Promise.race([fetch(e.request), ...(old ? [new Promise((_, no) => setTimeout(no, 4000))] : [])]); if (r.ok && (r.headers.get('content-type') || '').includes('text/html')) await c.put('/', r.clone()); return r; } catch (x) { if (old) return old; throw x; }
    })());
    return;
  }
  const keep = /^\/(assets|pic|food)\//.test(u.pathname) || /\.(ico|png|webp|webmanifest)$/.test(u.pathname);
  if (keep) e.respondWith((async () => {
    const c = await caches.open(/^\/(pic|food)\//.test(u.pathname) ? PICS : SHELL), hit = await c.match(e.request);
    if (hit) return hit;
    const r = await fetch(e.request);
    // A missing program file is answered with the front page. That must never be kept in its place.
    if (r.ok && !(r.headers.get('content-type') || '').includes('text/html')) await c.put(e.request, r.clone());
    return r;
  })());
});
