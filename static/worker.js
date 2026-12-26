// 推論は Worker で行い、画面を止めない。
import * as ort from "./vendor/ort.js";
import { preprocess } from "./preprocess.js";
import { getManifest, loadModel } from "./model.js";

// 配信側の種類の設定に左右されないよう、.mjs ではなく .js の名前で置いている
ort.env.wasm.wasmPaths = {
  mjs: new URL("./vendor/ort-wasm-512.js", import.meta.url).href,
  wasm: new URL("./vendor/ort-wasm.wasm", import.meta.url).href,
};
let session, stage = "";

async function init({ threads, base }) {
  ort.env.wasm.numThreads = self.crossOriginIsolated ? threads : 1;
  stage = "モデルを端末から読むところ";
  const model = await loadModel(await getManifest(base));
  stage = "判定の準備";
  session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  stage = "1回目の判定";
  await run({ rgba: new Uint8ClampedArray(224 * 224 * 4), w: 224, h: 224 }); // 1回目は遅いので先に済ませる
  stage = "";
  return { threads: ort.env.wasm.numThreads };
}

async function run({ rgba, w, h }) {
  const t0 = performance.now();
  const input = new ort.Tensor("float32", preprocess(rgba, w, h), [1, 3, 224, 224]);
  const t1 = performance.now();
  const out = await session.run({ [session.inputNames[0]]: input });
  const v = Float32Array.from(out[session.outputNames[0]].data);
  return { v, pre: t1 - t0, infer: performance.now() - t1 };
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ id: data.id, ok: await (data.type === "init" ? init(data) : run(data)) });
  } catch (e) {
    self.postMessage({ id: data.id, error: (e?.message || String(e)) + (stage && `（${stage}で止まりました）`) });
  }
};
