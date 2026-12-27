// 通信なしで開くために保存する、画面の部品の一覧。画面（app.js）と sw.js の両方が読む。
self.SEAPARA = {
  cache: "seapara-shell-dev", // tools/build.ts が dev を、中身から決めた版に差し替える
  files: [
    "./", "./style.css", "./shell.js", "./app.js", "./classify.js", "./model.js", "./preprocess.js", "./worker.js",
    "./species.json", "./embeddings.json", "./app.webmanifest", "./icon-180.png", "./icon-512.png",
    "./vendor/ort.js", "./vendor/ort-wasm-512.js", "./vendor/ort-wasm.wasm",
  ],
};
