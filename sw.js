// Keeps a copy of the app on the phone so it opens without internet. Holds no family data.
const CACHE = 'family-tree-a01b22d09b';
const FILES = ['./', 'LICENSE-eb-garamond.txt', 'LICENSE-im-fell-english.txt', 'app.js', 'eb-garamond-latin-400-normal.woff2', 'eb-garamond-latin-600-normal.woff2', 'eb-garamond-latin-ext-400-normal.woff2', 'eb-garamond-latin-ext-600-normal.woff2', 'flourish.svg', 'icon-180.png', 'icon-512.png', 'im-fell-english-latin-400-italic.woff2', 'im-fell-english-latin-400-normal.woff2', 'index.html', 'manifest.webmanifest', 'paper.webp', 'styles.css', 'tree-art-night.webp', 'tree-art.webp', 'tree.js'];
self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('family-tree-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
