/* 三問 Service Worker：network-first（永遠先抓網路，離線才用快取）。
   HTML 用 cache:reload 強制拿最新，避免 GitHub Pages 10 分鐘快取造成 stale。
   只攔同源 GET；跨域（GAS / Firebase / CDN）一律不碰。 */
const CACHE = 'qqq-v1';
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const isNav = req.mode === 'navigate';
  e.respondWith(
    fetch(req, isNav ? { cache: 'reload' } : {})
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(req).then((m) => m || Response.error()))
  );
});
