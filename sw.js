/* Keeps a copy of the page itself so the planner opens without a connection.
   Always asks the network first, so an update is never hidden by the copy. */
const CACHE = 'planner-v3';
const FILES = ['./', './index.html', './styles.css', './text.js', './store.js', './app.js', './manifest.json',
  './icon.svg', './icon-192.png', './golos-latin.woff2', './golos-cyrillic.woff2', './golos-cyrillic-ext.woff2',
  './podkova-latin.woff2', './podkova-cyrillic.woff2', './podkova-cyrillic-ext.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith('planner-') && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) cache.put(url.origin + url.pathname, res.clone());
      return res;
    });
    if (!saved) return fresh;
    // On a very slow connection, open from the copy rather than show nothing
    const slow = new Promise((done) => { setTimeout(() => done(saved), 3000); });
    return Promise.race([fresh.catch(() => saved), slow]);
  })());
});
