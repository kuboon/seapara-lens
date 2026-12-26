// 画面の部品をまとめて保存し、館内で通信がなくても開けるようにする。
// モデル本体は app.js が別に保存するので、ここでは触らない。
const VERSION = "dev"; // tools/build.ts が中身から決めた値に差し替える
const SHELL = `seapara-shell-${VERSION}`;
const FILES = [
  "./", "./style.css", "./app.js", "./classify.js", "./model.js", "./preprocess.js", "./worker.js",
  "./species.json", "./embeddings.json", "./app.webmanifest", "./icon-180.png", "./icon-512.png",
  "./vendor/ort.js", "./vendor/ort-wasm-512.js", "./vendor/ort-wasm.wasm",
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("seapara-shell-") && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});
// ヘッダーを付けられない置き場（GitHub Pages など）でも複数スレッドを使えるように足す
function isolate(res) {
  if (!res || res.type === "opaque" || res.status === 0) return res;
  const h = new Headers(res.headers);
  h.set("cross-origin-opener-policy", "same-origin");
  h.set("cross-origin-embedder-policy", "require-corp");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/model/")) return;
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const hit = await c.match(e.request, { ignoreSearch: true }) ||
      (e.request.mode === "navigate" ? await c.match("./") : undefined);
    return isolate(hit || await fetch(e.request));
  })());
});
