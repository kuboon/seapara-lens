// 通信なしで開くために保存する、画面の部品の一覧。画面（app.js）と sw.js の両方が読む。
self.SEAPARA = {
  cache: "seapara-shell-dev", // tools/build.ts が dev を、中身から決めた版に差し替える
  files: [
    "./", "./style.css", "./shell.js", "./app.js", "./classify.js", "./model.js", "./records.js", "./preprocess.js", "./worker.js",
    "./species.json", "./embeddings.json", "./app.webmanifest", "./icon-180.png", "./icon-512.png",
    "./vendor/ort.js", "./vendor/ort-wasm-512.js", "./vendor/ort-wasm.wasm",
  ],
  /** 足りない部品だけを1つずつ取って保存する。全部読み終えてから入れ、途切れたら3回まで取り直す。 */
  async save(onProgress = () => {}) {
    const c = await caches.open(this.cache);
    let n = 0;
    for (const f of this.files) {
      for (let i = 1; !await c.match(f); i++) {
        try {
          const res = await fetch(`${f}?save=${this.cache}`, { cache: "no-cache" }); // ?save の分は sw.js が触らない
          if (!res.ok) throw new Error(res.status);
          const type = res.headers.get("content-type") ?? "application/octet-stream";
          await c.put(f, new Response(await res.arrayBuffer(), { headers: { "content-type": type } }));
        } catch (e) {
          if (i >= 3) throw new Error(`画面の部品を保存できませんでした（${f} ${e.message}）。もう一度押してください`);
          await new Promise((r) => setTimeout(r, 1000 * i));
        }
      }
      onProgress(++n, this.files.length);
    }
  },
};
