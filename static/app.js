import { decodeEmbeddings, rank, Smoother, verdict } from "./classify.js";
import { getManifest, isSaved, saveModel } from "./model.js";
import { addRecord, allRecords, deleteRecord, fileName, groupRecords, plain, putRecord, readPhoto, toName } from "./records.js";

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
    shell = navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch((e) => console.warn("sw", e));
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
  await refreshRecords();
  manifest = await getManifest(base);
  $("size").textContent = `約${Math.round(manifest.bytes / 1e6)}MB`;
  if (await isSaved(manifest)) {
    await start();
    await saveShell(() => {}).catch((e) => console.warn("shell", e));
    await showOffline();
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
    await showOffline();
  } catch (e) { fail(e); }
};
/** 圏外で開くための画面の部品を保存する。Service Worker を使えない環境では何もしない。 */
async function saveShell(onProgress) {
  if (!await shell) return;
  await self.SEAPARA.save(onProgress);
}
async function offlineReady() {
  if (!manifest || !await isSaved(manifest)) return "まだです。「保存して準備する」が済んでいません";
  if (!(await navigator.serviceWorker?.getRegistration())?.active) return "まだです。このブラウザでは使えないかもしれません";
  // 開いている間に新しい版へ入れ替わると保存先の名前も変わるので、どの版の保存分でもよい
  for (const f of self.SEAPARA.files) if (!await caches.match(f)) return "まだです。通信できる場所で開き直してください";
  return "できています";
}
async function showOffline() {
  const text = `通信なしで使う準備: ${await offlineReady().catch((e) => e.message || String(e))}`;
  $("offline").textContent = $("offlineBar").textContent = text;
}
function fail(e) {
  $("save").disabled = false;
  $("progress").hidden = true;
  $("prepError").textContent = `${e.message || e}［版9］`;
}

// ---- カメラと写真 ----
// src: いま映しているもの。x, y は枠の中心が指す元画像の座標。
// last: 画面に出ている判定の結果。撮ったときの候補になる。
let src = null, last = null, stream = null, held = false, zoom = 1;
const smooth = new Smoother();
const grab = document.createElement("canvas");
const g = grab.getContext("2d", { willReadFrequently: true });

async function openCamera() {
  $("photo").hidden = true;
  $("video").hidden = false;
  src = last = null;
  smooth.clear();
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotSupportedError");
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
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
/** 止めた覚えがないのに映像が止まっていたら動かす。それでも動かなければカメラを開き直す。 */
let waking = 0;
async function wakeCamera() {
  const from = src, turn = ++waking; // 続けて呼ばれたら、最後の1回だけが見届ける
  const idle = () => turn !== waking || src !== from || !from?.live || held || document.hidden;
  if (idle()) return;
  const v = from.el, t = v.currentTime, pause = (ms) => new Promise((r) => setTimeout(r, ms));
  await Promise.race([v.play().catch(() => {}), pause(1000)]);
  await pause(1000);
  const moving = stream?.getVideoTracks()[0]?.readyState === "live" && !v.paused && v.currentTime !== t;
  if (moving || idle()) return;
  closeCamera();
  await openCamera();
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
  last = null;
  src = { el: c, live: false, x: c.width / 2, y: c.height / 2, at: file.lastModified || Date.now() };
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
  const from = Math.max(1, Math.round(q.half * 2));
  // カメラの映像は記録のために大きく取るので、判定に渡す分は小さくして速さを保つ
  const size = src.live ? Math.min(from, 640) : from;
  grab.width = grab.height = size;
  g.drawImage(src.el, Math.round(q.x - q.half), Math.round(q.y - q.half), from, from, 0, 0, size, size);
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
    if (!held && !document.hidden && src?.live && !document.querySelector("dialog[open]")) await classifyOnce();
    await new Promise((r) => setTimeout(r, 120));
  }
}

function show(result, ms) {
  last = result;
  const v = verdict(result);
  const kind = v !== "none" && v !== "sure" && result.kindP >= 0.6 && result.kind !== "その他" ? `${result.kind}のなかまです。` : "";
  $("status").textContent = kind + VERDICT[v] + (params.has("debug") ? `（${Math.round(ms)}ms sim ${result.items[0].sim.toFixed(3)}）` : "");
  const [first, ...rest] = result.items.map((i) => ({ ...i, s: bySci.get(i.sci) }));
  const best = $("best");
  best.replaceChildren();
  if (v !== "none") {
    const b = el("b", first.s.ja), i = el("i", first.s.sci);
    best.append(b, i, el("span", `　${percent(first.p)}　${first.s.area}${first.s.note ? "　" + first.s.note : ""}`));
  }
  $("others").replaceChildren(...(v === "none" ? [] : rest).map((r) => {
    const li = el("li"), m = el("span"), bar = el("i");
    m.className = "m";
    bar.style.width = `${r.p * 100}%`;
    m.append(bar);
    li.append(el("span", r.s.ja), m, el("span", percent(r.p)));
    return li;
  }));
}
const percent = (p) => (p < 0.01 ? "<1%" : `${Math.round(p * 100)}%`);
function el(tag, text) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  return e;
}

function setHeld(h) {
  held = h;
  $("hold").textContent = src && !src.live ? "カメラに戻る" : h ? (src ? "再開" : "カメラを開く") : "止める";
  $("shutter").textContent = src && !src.live ? "記録に残す" : "撮影";
  $("shutter").disabled = !src;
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
  if (!document.hidden) wakeCamera();
});
for (const d of document.querySelectorAll("dialog")) {
  d.addEventListener("close", () => { if (!document.querySelector("dialog[open]")) wakeCamera(); });
}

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

// ---- 撮影と記録 ----
const nameOf = (sci) => bySci.get(sci)?.ja;
const titleOf = (r) => (r.sci && nameOf(r.sci)) || r.name;
const when = (at) => new Date(at).toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
let records = [], groups = { unnamed: [], found: [] };

async function refreshRecords() {
  try { records = await allRecords(); } catch (e) { console.warn("records", e); }
  groups = groupRecords(records, nameOf);
  $("count").textContent = groups.found.length || "";
  $("albumFromPrep").hidden = !records.length;
}

/** 表示しなくなったら URL を手放す。写真が増えてもメモリに残さないため。 */
function picture(bytes, urls, alt) {
  const img = el("img"), url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
  urls.push(url);
  img.src = url;
  img.alt = alt;
  return img;
}
const release = (urls) => { for (const u of urls.splice(0)) URL.revokeObjectURL(u); };

function jpeg(sx, sy, sw, sh, w, h, quality) {
  const c = el("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  c.getContext("2d").drawImage(src.el, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return new Promise((ok, ng) => c.toBlob((b) => {
    c.width = c.height = 0; // iPhone は canvas のメモリをなかなか返さない
    b ? ok(b.arrayBuffer()) : ng(new Error("写真にできませんでした"));
  }, "image/jpeg", quality));
}
/** カメラは画面に見えている範囲、選んだ写真は全体を残す。小さな絵は枠の中だけ。 */
async function takeShot() {
  const q = geometry(), st = $("stage");
  if (!q.scale) throw new Error("映像がまだ来ていません");
  let photo;
  if (src.live) {
    const w = Math.min(q.w, st.clientWidth / q.scale), h = Math.min(q.h, st.clientHeight / q.scale);
    photo = jpeg(q.x - w / 2, q.y - h / 2, w, h, w, h, 0.9);
  } else photo = jpeg(0, 0, q.w, q.h, q.w, q.h, 0.9);
  const thumb = jpeg(q.x - q.half, q.y - q.half, q.half * 2, q.half * 2, 320, 320, 0.8);
  return { photo: await photo, thumb: await thumb };
}

$("shutter").onclick = async () => {
  if (!src) return;
  const from = src;
  let rec = records.find((r) => r.id === from.saved);
  $("shutter").disabled = true;
  try {
    if (!rec) {
      const at = from.at ?? Date.now();
      const candidates = (last?.items ?? []).map(({ sci, p }) => ({ sci, p }));
      const { photo, thumb } = await takeShot();
      rec = { id: crypto.randomUUID(), at, sci: null, name: null, candidates, thumb };
      await addRecord(rec, photo);
      if (!from.live) from.saved = rec.id;
      navigator.storage?.persist?.().catch(() => {});
      await refreshRecords();
    }
  } catch (e) {
    toast(`写真を残せませんでした（${e.message || e}）`);
    return;
  } finally { $("shutter").disabled = !src; }
  const before = new Set(groups.found.map((f) => f.name));
  const done = await askName(rec, "写真を残しました。名前はあとからでも選べます。");
  if (done === "deleted") { from.saved = undefined; toast("写真を消しました"); }
  else if (done === "named") toast(before.has(titleOf(rec)) ? `${titleOf(rec)}を記録しました` : `${titleOf(rec)}を見つけました。${groups.found.length}種類めです`);
  smooth.clear();
};

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4000);
}

/** 名前を選んでもらう。"named"、"deleted"、選ばずに閉じたら undefined を返す。 */
function askName(rec, note) {
  const urls = [], d = $("namer");
  let done;
  const choose = async (name) => {
    try {
      Object.assign(rec, name);
      await putRecord(rec);
      await refreshRecords();
      done = "named";
      d.close();
    } catch (e) { $("namerNote").textContent = `記録できませんでした（${e.message || e}）`; }
  };
  const button = (label, sub, name) => {
    const b = el("button", label);
    if (sub) b.append(el("small", sub));
    b.onclick = () => choose(name);
    return b;
  };
  $("namerNote").textContent = note;
  const img = picture(rec.thumb, urls, "残した写真");
  $("namerPhoto").src = img.src;
  $("candidates").replaceChildren(...rec.candidates.filter((c) => bySci.has(c.sci))
    .map((c) => button(nameOf(c.sci), percent(c.p), { sci: c.sci, name: nameOf(c.sci) })));
  const search = () => {
    const text = $("nameInput").value.trim(), q = plain(text);
    const hits = !q ? [] : species.filter((s) => [s.ja, s.sci, s.en].some((t) => plain(t).includes(q))).slice(0, 8);
    const list = hits.map((s) => button(s.ja, s.area, { sci: s.sci, name: s.ja }));
    if (text && !toName(text, species).sci) list.push(button(`「${text}」として記録する`, "一覧にない名前", toName(text, species)));
    $("nameHits").replaceChildren(...list);
  };
  $("nameInput").value = "";
  $("nameInput").oninput = search;
  search();
  $("nameLater").onclick = () => d.close();
  $("discard").onclick = async () => { if (await remove(rec)) { done = "deleted"; d.close(); } };
  d.showModal();
  d.scrollTop = 0;
  return new Promise((ok) => d.addEventListener("close", () => { release(urls); ok(done); }, { once: true }));
}
/** confirm() を使うと iPhone でカメラの映像が止まることがあるので、ページの中で聞く。 */
function remove(rec) {
  const d = $("sure");
  let done = false;
  $("sureNote").textContent = "元に戻せません。";
  $("sureNo").onclick = () => d.close();
  $("sureYes").onclick = async () => {
    try {
      await deleteRecord(rec.id);
      await refreshRecords();
      done = true;
      d.close();
    } catch (e) { $("sureNote").textContent = `消せませんでした（${e.message || e}）`; }
  };
  d.showModal();
  return new Promise((ok) => d.addEventListener("close", () => ok(done), { once: true }));
}

const thumbs = [];
function drawRecords() {
  release(thumbs);
  const { unnamed, found } = groups;
  $("recordsNote").textContent = records.length
    ? `${found.length}種類、写真${records.length}枚`
    : "まだ記録がありません。生き物を枠に入れて「撮影」を押すと、ここに残ります。";
  const card = (r, title, sub, open) => {
    const b = el("button");
    b.append(picture(r.thumb, thumbs, ""), el("b", title), el("small", sub));
    b.onclick = open;
    return b;
  };
  $("unnamed").hidden = !unnamed.length;
  $("unnamed").querySelector(".grid").replaceChildren(...unnamed.map((r) => card(r, "名前はまだ", when(r.at), () => showDetail((x) => x.id === r.id))));
  $("found").hidden = !found.length;
  $("found").querySelector(".grid").replaceChildren(...found.map((f) =>
    card(f.records[0], f.name, f.records.length > 1 ? `${f.records.length}枚` : when(f.records[0].at), () => showDetail((x) => titleOf(x) === f.name))));
}

/** pick に合う記録を1枚ずつ大きく見せる。名前を変えたり消したりして1枚もなくなったら閉じる。 */
const shots = [];
let drawing = 0;
async function drawDetail(pick) {
  const turn = ++drawing, list = records.filter(pick);
  release(shots);
  $("shots").replaceChildren();
  if (!list.length) { $("detail").close(); return; }
  const title = titleOf(list[0]), s = bySci.get(list[0].sci);
  $("detailName").textContent = title || "名前はまだ";
  $("detailInfo").textContent = s ? `${s.sci}　${s.area}` : "";
  for (const r of list) {
    let bytes;
    try { bytes = await readPhoto(r.id); } catch (e) { console.warn("photo", e); }
    if (turn !== drawing) return; // 読んでいる間に描き直しが始まった
    const box = el("figure"), act = el("div"), rename = el("button", titleOf(r) ? "名前を変える" : "名前を選ぶ"), del = el("button", "消す");
    rename.onclick = async () => { if (await askName(r, titleOf(r) ? `いまの名前: ${titleOf(r)}` : "")) await drawDetail(pick); };
    del.onclick = async () => { if (await remove(r)) await drawDetail(pick); };
    act.append(rename);
    if (bytes) {
      const save = el("button", "書き出す");
      save.onclick = () => exportPhoto(bytes, fileName(titleOf(r), r.at));
      act.append(save);
      box.append(picture(bytes, shots, title || "名前がまだの写真"));
    } else box.append(el("p", "写真を読めませんでした"));
    act.append(del);
    box.append(el("figcaption", when(r.at)), act);
    $("shots").append(box);
  }
}
function showDetail(pick) {
  $("detail").showModal();
  $("detail").scrollTop = 0;
  drawDetail(pick);
}
/** 共有メニューを開く（iPhone では「画像を保存」で写真アプリに入る）。使えなければダウンロードする。 */
async function exportPhoto(bytes, name) {
  const file = new File([bytes], name, { type: "image/jpeg" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = el("a"), url = URL.createObjectURL(file);
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
$("album").onclick = $("albumFromPrep").onclick = () => { drawRecords(); $("records").showModal(); $("records").scrollTop = 0; };
$("closeRecords").onclick = () => $("records").close();
$("closeDetail").onclick = () => $("detail").close();
$("detail").addEventListener("close", () => { drawing++; release(shots); $("shots").replaceChildren(); drawRecords(); });
$("records").addEventListener("close", () => release(thumbs));

// ---- 一覧 ----
function drawBook(q) {
  const hit = species.filter((s) => !q || [s.ja, s.sci, s.en, s.note].some((t) => plain(t).includes(q)));
  const found = new Set(records.map((r) => r.sci));
  const n = species.filter((s) => found.has(s.sci)).length;
  $("bookNote").textContent = `${species.length}件${n ? `のうち${n}件を見つけました` : ""}。シーパラが全種の一覧を出していないので、載っていない生き物もいます。`;
  $("species").replaceChildren(...hit.map((s) => {
    const li = el("li"), where = el("small", `${s.area}。${TIER[s.tier]}（${s.year}年）`);
    li.append(el("b", s.ja), " ", ...(found.has(s.sci) ? [el("mark", "見つけた"), " "] : []), el("i", s.sci), el("br"), where);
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
$("search").oninput = (e) => drawBook(plain(e.target.value));
$("list").onclick = $("listFromPrep").onclick = () => { showOffline(); drawBook(plain($("search").value)); $("book").showModal(); };
$("closeBook").onclick = () => $("book").close();

boot().catch(fail);
