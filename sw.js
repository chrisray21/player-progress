// Lets the app open with no signal. Scores themselves are handled by js/store.js.
const CACHE = 'skills-v1';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'fonts/anton.woff', 'icons/icon-192.png',
  'js/app.js', 'js/logic.js', 'js/store.js', 'js/ui.js', 'js/report.js', 'js/firebase-config.js'];
const SDK = ['app', 'auth', 'firestore'].map(s => `https://www.gstatic.com/firebasejs/13.5.1/firebase-${s}.js`);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(async c => {
    await c.addAll(SHELL);
    await Promise.allSettled(SDK.map(u => c.add(u)));
  }).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k.startsWith('skills-')).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.href.startsWith('https://www.gstatic.com/firebasejs/')) {
    event.respondWith(caches.match(request.url).then(hit => hit || fetch(request).then(r => save(url.href, r))));
  } else if (url.origin === location.origin) {
    event.respondWith(fresh(request));
  }
});
async function save(key, response) {
  if (response.ok) (await caches.open(CACHE)).put(key, response.clone());
  return response;
}
// Newest version when there is signal, saved copy when there is none or it is too slow.
async function fresh(request) {
  const cached = await caches.match(request, { ignoreSearch: true });
  const network = fetch(request, { cache: 'no-cache' }).then(r => save(request, r));
  if (!cached) return network;
  network.catch(() => {});
  return Promise.race([network.catch(() => cached), new Promise(done => setTimeout(() => done(cached), 3000))]);
}
