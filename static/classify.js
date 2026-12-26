// 画像ベクトルと種名ベクトルの比較。DOM に触らないのでそのままテストできる。
export function decodeEmbeddings(json) {
  const bin = atob(json.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const data = new Float32Array(bytes.buffer);
  if (data.length !== json.order.length * json.dim) throw new Error("embeddings.json の大きさが合いません");
  return { ...json, data };
}

export function normalize(v) {
  let s = 0;
  for (const x of v) s += x * x;
  s = Math.sqrt(s) || 1;
  return Float32Array.from(v, (x) => x / s);
}

export const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/**
 * @param {Float32Array} image
 * @param {any} emb
 * @param {{top?: number, scale?: number, minSim?: number, kindOf?: (sci: string) => string}} [opts]
 * 候補を近い順に返す。p は候補全体での割合、sim はコサイン類似度。
 * kind は「魚」「サメ・エイ」などの仲間ごとに割合を足したもの。種で迷っても仲間は当たりやすい。
 * 「どれでもない」は、全体のいちばん近い sim が minSim に届かないとき。
 */
export function rank(image, emb, { top = 5, scale = 100, minSim = 0, kindOf } = {}) {
  const n = emb.order.length;
  const sims = new Float32Array(n);
  for (let i = 0; i < n; i++) sims[i] = dot(image, emb.data.subarray(i * emb.dim, (i + 1) * emb.dim));
  const max = Math.max(...sims);
  let sum = 0;
  const p = Array.from(sims, (s) => { const e = Math.exp(scale * (s - max)); sum += e; return e; });
  const kinds = {};
  if (kindOf) p.forEach((v, i) => { const k = kindOf(emb.order[i]); kinds[k] = (kinds[k] ?? 0) + v / sum; });
  const [kind, kindP] = Object.entries(kinds).sort((a, b) => b[1] - a[1])[0] ?? [];
  const items = p.map((v, i) => ({ sci: emb.order[i], p: v / sum, sim: sims[i] }))
    .sort((a, b) => b.p - a.p).slice(0, top);
  return { items, fits: max >= minSim, kind, kindP };
}

export function verdict({ items, fits }) {
  if (!fits) return "none";
  const p = items[0].p;
  return p >= 0.7 ? "sure" : p >= 0.4 ? "maybe" : "unsure";
}

/** 連続するコマのベクトルを平均して、ちらつきを抑える。別のものを映したら捨てる。 */
export class Smoother {
  constructor({ keep = 0.6, reset = 0.6 } = {}) { this.keep = keep; this.reset = reset; this.v = null; }
  push(v) {
    if (!this.v || dot(this.v, v) < this.reset) this.v = normalize(v);
    else this.v = normalize(v.map((x, i) => this.keep * this.v[i] + (1 - this.keep) * x));
    return this.v;
  }
  clear() { this.v = null; }
}
