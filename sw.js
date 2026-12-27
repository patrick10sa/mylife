// Con conexión sirve la última versión; sin conexión (o si tarda más de 3 s), la guardada.
const CACHE = "mylife-827989526c";
const FILES = ["./", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith("mylife-") && k !== "mylife-app" && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  const key = req.mode === "navigate" ? "./" : req;
  const red = fetch(req).then(async (r) => {
    if (r.ok) await (await caches.open(CACHE)).put(key, r.clone());
    return r;
  });
  e.waitUntil(red.catch(() => {}));
  e.respondWith((async () => {
    const guardada = await caches.match(key);
    if (!guardada) return red;
    const espera = new Promise((ok) => setTimeout(ok, 3000, guardada.clone()));
    return Promise.race([red.catch(() => guardada), espera]);
  })());
});
