// 保存しておいた画面の部品を返し、館内で通信がなくても開けるようにする。
// はじめの保存は app.js が行う。ここでは、新しい版に変わるときだけまとめて取り直す。
// モデル本体は model.js が別に保存するので触らない。
// 版を付けておくと、sw.js の中身も毎回変わり、古い shell.js を読むこともない
importScripts("./shell.js?save=dev");
const SHELL = self.SEAPARA.cache;
self.addEventListener("install", (e) => {
  if (!self.registration.active) { self.skipWaiting(); return; }
  e.waitUntil(self.SEAPARA.save().then(() => self.skipWaiting()));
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
// 下の階層には PR のプレビューが置かれるので、保存した画面で代わりをしない
const home = (url) => !url.pathname.slice(new URL("./", location).pathname.length).includes("/");
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/model/") || url.searchParams.has("save")) return;
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const hit = await c.match(e.request, { ignoreSearch: true }) ||
      (e.request.mode === "navigate" && home(url) ? await c.match("./") : undefined);
    return isolate(hit || await fetch(e.request));
  })());
});
