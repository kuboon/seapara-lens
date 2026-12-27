import { decodeEmbeddings, rank, Smoother, verdict } from "./classify.js";
import { getManifest, isSaved, saveModel } from "./model.js";

const $ = (id) => document.getElementById(id);
const base = new URL("./", document.baseURI);
const params = new URLSearchParams(location.search);

const TIER = {
  A: "公式サイトに掲載", B: "飼育員の連載やイベントの記事に掲載",
  C: "来館した人の記録", G: "大まかな分類だけ",
};
const VERDICT = {
  sure: "これだと思います", maybe: "たぶんこれです",
  unsure: "迷っています。拡大するか、角度を変えてみてください",
  none: "候補の中に当てはまる生き物が見つかりません",
};

let species, sources, emb, manifest, shell;
const bySci = new Map();

// ---- Worker ----
let worker, seq = 0;
const waiting = new Map();
function ask(type, data = {}, transfer = []) {
  if (!worker) {
    worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data: d }) => {
      const w = waiting.get(d.id);
      waiting.delete(d.id);
      d.error ? w.reject(new Error(d.error)) : w.resolve(d.ok);
    };
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.reject(new Error(e.message || "判定の部品が止まりました"));
      waiting.clear();
    };
  }
  return new Promise((resolve, reject) => {
    waiting.set(++seq, { resolve, reject });
    worker.postMessage({ id: seq, type, ...data }, transfer);
  });
}

// ---- 準備画面 ----
async function boot() {
  if ("serviceWorker" in navigator) {
    shell = navigator.serviceWorker.register("./sw.js").catch((e) => console.warn("sw", e));
  }
  const [s, e] = await Promise.all(["species.json", "embeddings.json"].map(async (f) => {
    const r = await fetch(new URL(f, base));
    if (!r.ok) throw new Error(`${f} を読めませんでした`);
    return r.json();
  }));
  ({ species, sources } = s);
  emb = decodeEmbeddings(e);
  for (const x of species) bySci.set(x.sci, x);
  drawBook("");
  manifest = await getManifest(base);
  $("size").textContent = `約${Math.round(manifest.bytes / 1e6)}MB`;
  if (await isSaved(manifest)) {
    await start();
    saveShell(() => {}).catch((e) => console.warn("shell", e));
  }
}

async function start() {
  $("save").disabled = true;
  $("progress").hidden = false;
  $("bar").style.width = "100%";
  $("progressText").textContent = "モデルを読み込んでいます";
  // iPhone と iPad はメモリの制限がきついので1スレッドで動かす
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const threads = Number(params.get("threads")) || (ios ? 1 : 0) || Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  await init(threads);
  $("prep").hidden = true;
  $("lens").hidden = false;
  await openCamera();
  loop();
}

/** 複数スレッドで固まる端末があるので、25秒で返らなければ1スレッドでやり直す。 */
async function init(threads) {
  let slow = false;
  try { slow = localStorage.getItem("seapara-threads") === "1"; } catch { /* 保存できない環境 */ }
  if (threads > 1 && !slow) {
    const ok = await Promise.race([
      ask("init", { threads, base: base.href }).then(() => true, () => false),
      new Promise((r) => setTimeout(r, 25000, false)),
    ]);
    if (ok) return;
    dropWorker();
    try { localStorage.setItem("seapara-threads", "1"); } catch { /* 同上 */ }
  }
  // 失敗した Worker は使い回せないので捨て、もう一度押せば新しく始まるようにする
  try { await ask("init", { threads: 1, base: base.href }); } catch (e) { dropWorker(); throw e; }
}
function dropWorker() {
  worker?.terminate();
  worker = null;
  waiting.clear();
}

$("save").onclick = async () => {
  $("save").disabled = true;
  $("prepError").textContent = "";
  $("progress").hidden = false;
  try {
    await navigator.storage?.persist?.();
    manifest ??= await getManifest(base);
    await saveModel(base, manifest, (n, all) => {
      $("bar").style.width = `${(100 * n) / all}%`;
      $("progressText").textContent = `${Math.round(n / 1e6)} / ${Math.round(all / 1e6)} MB`;
    });
    await saveShell((n, all) => { $("progressText").textContent = `画面の部品を保存しています ${n} / ${all}`; });
    await start();
  } catch (e) { fail(e); }
};
/** 圏外で開くための画面の部品を保存する。Service Worker を使えない環境では何もしない。 */
async function saveShell(onProgress) {
  if (!await shell) return;
  const { cache, files } = self.SEAPARA, c = await caches.open(cache);
  let n = 0;
  for (const f of files) {
    if (!await c.match(f)) {
      const res = await fetch(f, { cache: "no-cache" });
      if (!res.ok) throw new Error(`画面の部品を保存できませんでした（${f} ${res.status}）`);
      await c.put(f, res);
    }
    onProgress(++n, files.length);
  }
}
async function offlineReady() {
  if (!manifest || !await isSaved(manifest)) return "まだです。「保存して準備する」が済んでいません";
  if (!(await navigator.serviceWorker?.getRegistration())?.active) return "まだです。このブラウザでは使えないかもしれません";
  const c = await caches.open(self.SEAPARA.cache);
  for (const f of self.SEAPARA.files) if (!await c.match(f)) return "まだです。通信できる場所で開き直してください";
  return "できています";
}
async function showOffline() {
  $("offline").textContent = "";
  $("offline").textContent = `通信なしで使う準備: ${await offlineReady().catch((e) => e.message || String(e))}`;
}
function fail(e) {
  $("save").disabled = false;
  $("progress").hidden = true;
  $("prepError").textContent = `${e.message || e}［版4］`;
}

// ---- カメラと写真 ----
// src: いま映しているもの。x, y は枠の中心が指す元画像の座標。
let src = null, stream = null, held = false, zoom = 1;
const smooth = new Smoother();
const grab = document.createElement("canvas");
const g = grab.getContext("2d", { willReadFrequently: true });

async function openCamera() {
  $("photo").hidden = true;
  $("video").hidden = false;
  src = null;
  smooth.clear();
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotSupportedError");
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    const v = $("video");
    v.srcObject = stream;
    await v.play();
    src = { el: v, live: true };
    setHeld(false);
    $("hint").textContent = "";
  } catch (e) {
    setHeld(true);
    $("hint").textContent = e.name === "NotAllowedError"
      ? "カメラが許可されていません。「写真」から撮るか選べます"
      : "カメラを使えません。「写真」から撮るか選べます";
  }
  layout();
}
function closeCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

async function openPhoto(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { $("status").textContent = "この写真は開けませんでした。JPEG か PNG で試してください"; return; }
  closeCamera();
  const c = $("photo"), k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  $("video").hidden = true;
  c.hidden = false;
  $("zoom").value = zoom = 1;
  src = { el: c, live: false, x: c.width / 2, y: c.height / 2 };
  setHeld(true);
  $("hint").textContent = "指で動かして、生き物を枠に合わせられます";
  layout();
  await classifyOnce();
}

const dims = () => src.live ? [src.el.videoWidth, src.el.videoHeight] : [src.el.width, src.el.height];

/** 枠の一辺と、元画像1pxが画面で何pxか */
function geometry() {
  const st = $("stage"), side = Math.round(Math.min(st.clientWidth, st.clientHeight) * 0.82);
  if (!src) return { side };
  const [w, h] = dims();
  if (!w || !h) return { side };
  const fit = src.live ? Math.max(st.clientWidth / w, st.clientHeight / h) : side / Math.min(w, h);
  const scale = fit * zoom, half = side / scale / 2;
  const x = Math.min(w - half, Math.max(half, src.live ? w / 2 : src.x));
  const y = Math.min(h - half, Math.max(half, src.live ? h / 2 : src.y));
  return { side, scale, w, h, x, y, half };
}
function layout() {
  const q = geometry();
  $("reticle").style.width = $("reticle").style.height = `${q.side}px`;
  if (!q.scale) return;
  src.el.style.width = `${q.w}px`;
  src.el.style.height = `${q.h}px`;
  src.el.style.transform = `scale(${q.scale}) translate(${-q.x}px,${-q.y}px)`;
}

function capture() {
  const q = src && geometry();
  if (!q?.scale) return null;
  const size = Math.max(1, Math.round(q.half * 2));
  grab.width = grab.height = size;
  g.drawImage(src.el, Math.round(q.x - q.half), Math.round(q.y - q.half), size, size, 0, 0, size, size);
  return { rgba: g.getImageData(0, 0, size, size).data, w: size, h: size };
}

let busy = false, again = false;
async function classifyOnce() {
  if (busy) { again = true; return; }
  again = false;
  const from = src, shot = capture();
  if (!shot) return;
  busy = true;
  try {
    const t = performance.now();
    const r = await ask("run", shot, [shot.rgba.buffer]);
    if (from !== src) return; // 判定中にカメラと写真が切り替わった
    const v = from.live ? smooth.push(r.v) : r.v;
    show(rank(v, emb, { ...emb.calibration, kindOf: (s) => bySci.get(s).kind }), performance.now() - t);
  } catch (e) {
    $("status").textContent = `判定できませんでした（${e.message}）`;
  } finally {
    busy = false;
    if (again && src && !src.live) classifyOnce(); // 判定中に写真を選んだり動かしたりした分
  }
}
async function loop() {
  for (;;) {
    if (!held && !document.hidden && src?.live) await classifyOnce();
    await new Promise((r) => setTimeout(r, 120));
  }
}

function show(result, ms) {
  const v = verdict(result);
  const kind = v !== "none" && v !== "sure" && result.kindP >= 0.6 && result.kind !== "その他" ? `${result.kind}のなかまです。` : "";
  $("status").textContent = kind + VERDICT[v] + (params.has("debug") ? `（${Math.round(ms)}ms sim ${result.items[0].sim.toFixed(3)}）` : "");
  const [first, ...rest] = result.items.map((i) => ({ ...i, s: bySci.get(i.sci) }));
  const pct = (p) => (p < 0.01 ? "<1%" : `${Math.round(p * 100)}%`);
  const best = $("best");
  best.replaceChildren();
  if (v !== "none") {
    const b = el("b", first.s.ja), i = el("i", first.s.sci);
    best.append(b, i, el("span", `　${pct(first.p)}　${first.s.area}${first.s.note ? "　" + first.s.note : ""}`));
  }
  $("others").replaceChildren(...(v === "none" ? [] : rest).map((r) => {
    const li = el("li"), m = el("span"), bar = el("i");
    m.className = "m";
    bar.style.width = `${r.p * 100}%`;
    m.append(bar);
    li.append(el("span", r.s.ja), m, el("span", pct(r.p)));
    return li;
  }));
}
function el(tag, text) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  return e;
}

function setHeld(h) {
  held = h;
  $("hold").textContent = src && !src.live ? "カメラに戻る" : h ? (src ? "再開" : "カメラを開く") : "止める";
}
$("hold").onclick = async () => {
  if (!src || !src.live) return openCamera();
  if (held) { smooth.clear(); await src.el.play(); setHeld(false); } else { src.el.pause(); setHeld(true); }
};
$("pick").onclick = () => $("file").click();
$("file").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) openPhoto(f); };
$("zoom").oninput = (e) => { zoom = Number(e.target.value); layout(); };
$("zoom").onchange = () => { if (src && !src.live) classifyOnce(); else smooth.clear(); };
addEventListener("resize", layout);
$("video").addEventListener("loadedmetadata", layout);
$("video").addEventListener("resize", layout);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && src?.live && !held) src.el.play().catch(() => openCamera());
});

// 写真を指で動かす
let drag = null;
$("stage").addEventListener("pointerdown", (e) => {
  if (!src || src.live) return;
  drag = { x: e.clientX, y: e.clientY };
  $("stage").setPointerCapture(e.pointerId);
});
$("stage").addEventListener("pointermove", (e) => {
  if (!drag) return;
  const q = geometry();
  src.x = q.x - (e.clientX - drag.x) / q.scale;
  src.y = q.y - (e.clientY - drag.y) / q.scale;
  drag = { x: e.clientX, y: e.clientY };
  layout();
});
for (const t of ["pointerup", "pointercancel"]) {
  $("stage").addEventListener(t, () => { if (drag) { drag = null; classifyOnce(); } });
}

// ---- 一覧 ----
function drawBook(q) {
  const hit = species.filter((s) => !q || [s.ja, s.sci, s.en, s.note].some((t) => t.toLowerCase().includes(q)));
  $("bookNote").textContent = `${species.length}件。シーパラが全種の一覧を出していないので、載っていない生き物もいます。`;
  $("species").replaceChildren(...hit.map((s) => {
    const li = el("li"), where = el("small", `${s.area}。${TIER[s.tier]}（${s.year}年）`);
    li.append(el("b", s.ja), " ", el("i", s.sci), el("br"), where);
    for (const k of s.src) {
      const a = el("a", sources[k][0]);
      a.href = sources[k][1];
      a.target = "_blank";
      a.rel = "noopener";
      const sm = el("small", " ");
      sm.append(a);
      li.append(sm);
    }
    if (s.note) li.append(el("br"), el("small", s.note));
    return li;
  }));
}
$("search").oninput = (e) => drawBook(e.target.value.trim().toLowerCase());
$("list").onclick = $("listFromPrep").onclick = () => { showOffline(); $("book").showModal(); };
$("closeBook").onclick = () => $("book").close();

boot().catch(fail);
