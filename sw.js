// Keeps the whole app, including the built-in greens, on the phone so it opens instantly with no signal.
const V = 'gr-v10', SHELL = ['./', 'index.html', 'app.js', 'data/willow-creek.js', 'manifest.webmanifest', 'icon-180.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  // help videos stream straight from the web: too big to keep on the phone, and players need range requests
  if (u.origin !== location.origin || u.pathname.includes('/videos/')) return;
  // serve from the phone at once; refresh the copy in the background when there is signal
  e.respondWith(caches.open(V).then(c => c.match(e.request, {ignoreSearch: true}).then(hit => {
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  })));
});
