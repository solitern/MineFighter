// 离线可玩：页面优先取网络、断网用缓存；带哈希的静态资源直接用缓存。
const CACHE = 'minefighter-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  const net = () => fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy))); }
    return r;
  });
  e.respondWith(url.pathname.includes('/assets/')
    ? caches.match(key).then((hit) => hit || net())
    : net().catch(() => caches.match(key).then((hit) => hit || Response.error())));
});
