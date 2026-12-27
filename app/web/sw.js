// Lets the app open without internet after the first visit. API replies are never cached.
// Raise this number whenever the model or the design changes, so phones fetch the new one.
const CACHE = "mukh-drishti-v5";
const FILES = ["/", "style.css", "app.js", "ui.js", "cases.js", "store.js", "model.js", "supervisor.html", "supervisor.js", "about.html", "icon.svg",
  "manifest.webmanifest", "model/config.json", "vendor/ort.wasm.min.mjs", "vendor/ort-wasm-simd-threaded.mjs", "vendor/ort-wasm-simd-threaded.wasm"];

self.addEventListener("install", (e) => e.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(FILES);
  const config = await (await cache.match("model/config.json")).json();
  await cache.add(`model/${config.file}`);
  await self.skipWaiting();
})()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Large files have fixed contents, so use the saved copy. Try the network first for the rest.
    if (/\.(wasm|onnx)$/.test(url.pathname)) { const hit = await cache.match(e.request); if (hit) return hit; }
    try {
      const r = await fetch(e.request);
      if (r.ok) await cache.put(e.request, r.clone());
      return r;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
