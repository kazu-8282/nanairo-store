// 電波がなくても開けるように、アプリのファイルを端末に保存しておく。
// ファイルを更新したら CACHE の番号を上げる。
const CACHE = 'kakeibo-v3';
const FILES = ['./', 'index.html', 'style.css', 'js/app.js', 'js/logic.js', 'js/store.js', 'js/cloud.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// 保存してあるものをすぐ返し、裏で新しいものに入れ替える。
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(request, { ignoreSearch: true });
      const fresh = fetch(request)
        .then((res) => {
          if (res.ok) cache.put(request.url.split('?')[0], res.clone());
          return res;
        })
        .catch(() => cached || Response.error());
      return cached || fresh;
    }),
  );
});
