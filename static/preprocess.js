// open_clip（Pillow）の前処理と同じ計算を JS で行う。
// Resize(224, bicubic, antialias) → CenterCrop(224) → /255 → 正規化。
// canvas の drawImage は端末ごとに縮小の仕方が違うので使わない。
export const SIZE = 224;
const MEAN = [0.48145466, 0.4578275, 0.40821073];
const STD = [0.26862954, 0.26130258, 0.27577711];
const BITS = 22; // Pillow の PRECISION_BITS (32 - 8 - 2)

function cubic(x) {
  const a = -0.5;
  x = Math.abs(x);
  if (x < 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
  if (x < 2) return (((x - 5) * x + 8) * x - 4) * a;
  return 0;
}

function coefficients(inSize, outSize) {
  const scale = inSize / outSize;
  const fscale = Math.max(scale, 1);
  const support = 2 * fscale;
  const ksize = Math.ceil(support) * 2 + 1;
  const start = new Int32Array(outSize), count = new Int32Array(outSize);
  const k = new Int32Array(outSize * ksize);
  const w = new Float64Array(ksize);
  for (let o = 0; o < outSize; o++) {
    const center = (o + 0.5) * scale;
    const lo = Math.max(0, Math.trunc(center - support + 0.5));
    const n = Math.min(inSize, Math.trunc(center + support + 0.5)) - lo;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += w[i] = cubic((i + lo - center + 0.5) / fscale);
    for (let i = 0; i < n; i++) {
      const v = (w[i] / sum) * (1 << BITS);
      k[o * ksize + i] = Math.trunc(v < 0 ? v - 0.5 : v + 0.5);
    }
    start[o] = lo;
    count[o] = n;
  }
  return { ksize, start, count, k };
}

const clip8 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** RGBA → RGB の縮小。Pillow と同じく横、縦の順で、途中も8ビットに丸める。 */
export function resizeRGB(rgba, w, h, ow, oh) {
  const cx = coefficients(w, ow), cy = coefficients(h, oh);
  const half = 1 << (BITS - 1);
  const mid = new Uint8Array(ow * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < ow; x++) {
      const s = cx.start[x], n = cx.count[x], kb = x * cx.ksize;
      let r = half, g = half, b = half;
      for (let i = 0, p = (y * w + s) * 4; i < n; i++, p += 4) {
        const k = cx.k[kb + i];
        r += rgba[p] * k; g += rgba[p + 1] * k; b += rgba[p + 2] * k;
      }
      const q = (y * ow + x) * 3;
      mid[q] = clip8(r >> BITS); mid[q + 1] = clip8(g >> BITS); mid[q + 2] = clip8(b >> BITS);
    }
  }
  const out = new Uint8Array(ow * oh * 3);
  for (let y = 0; y < oh; y++) {
    const s = cy.start[y], n = cy.count[y], kb = y * cy.ksize;
    for (let x = 0; x < ow * 3; x++) {
      let v = half;
      for (let i = 0, p = s * ow * 3 + x; i < n; i++, p += ow * 3) v += mid[p] * cy.k[kb + i];
      out[y * ow * 3 + x] = clip8(v >> BITS);
    }
  }
  return out;
}

/** ImageData 相当（RGBA）→ [1,3,224,224] の Float32Array */
export function preprocess(rgba, w, h) {
  let ow = SIZE, oh = SIZE;
  if (w < h) oh = Math.trunc((SIZE * h) / w);
  else if (h < w) ow = Math.trunc((SIZE * w) / h);
  const rgb = resizeRGB(rgba, w, h, ow, oh);
  // torchvision の CenterCrop は偶数丸め（Python の round）
  const round = (v) => (v % 1 === 0.5 ? 2 * Math.round(v / 2) : Math.round(v));
  const left = round((ow - SIZE) / 2), top = round((oh - SIZE) / 2);
  const out = new Float32Array(3 * SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const p = ((y + top) * ow + x + left) * 3;
      for (let c = 0; c < 3; c++) {
        out[c * SIZE * SIZE + y * SIZE + x] = (rgb[p + c] / 255 - MEAN[c]) / STD[c];
      }
    }
  }
  return out;
}
