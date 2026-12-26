// 約87MBのモデルを分割して取り、端末に保存する。2回目からは通信しない。
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

async function readAll(res, onBytes) {
  const reader = res.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length; onBytes(value.length);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// 保存先。ふだんは Cache API、使えない環境（埋め込みのページなど）では IndexedDB。
function idb() {
  return new Promise((ok, ng) => {
    const r = indexedDB.open("seapara-lens", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ng(r.error);
  });
}
async function tx(mode, f) {
  const db = await idb();
  try {
    return await new Promise((ok, ng) => {
      const t = db.transaction("files", mode), r = f(t.objectStore("files"));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => ng(t.error ?? new Error("端末に保存できませんでした。空き容量を確かめてください"));
    });
  } finally { db.close(); }
}
const idbStore = {
  open: async (name) => ({
    match: async (u) => {
      const v = await tx("readonly", (s) => s.get(`${name} ${u}`));
      return v && new Response(v);
    },
    put: async (u, res) => { const b = await res.arrayBuffer(); await tx("readwrite", (s) => s.put(b, `${name} ${u}`)); },
  }),
  keys: async () => [...new Set((await tx("readonly", (s) => s.getAllKeys())).map((k) => k.split(" ")[0]))],
  delete: (name) => tx("readwrite", (s) => s.delete(IDBKeyRange.bound(`${name} `, `${name} \uffff`))),
};
let chosen;
const store = () => chosen ??= (async () => {
  try { await caches.open("seapara-manifest"); return caches; } catch { return idbStore; }
})();

// ページのアドレスが変わっても同じ保存分を使えるよう、置き場に関係ない名前で覚える
const key = (file) => new URL(file, "https://model.invalid/").href;
const cacheName = (m) => `seapara-model-${m.version}`;

export async function getManifest(base) {
  const url = new URL("model/manifest.json", base);
  const saved = await (await store()).open("seapara-manifest");
  try {
    const res = await fetch(url, { cache: "no-cache" });
    if (res.ok) { await saved.put(key("manifest.json"), res.clone()); return await res.json(); }
  } catch { /* オフライン */ }
  const hit = await saved.match(key("manifest.json"));
  if (!hit) throw new Error("モデルの情報を読めませんでした。通信できる場所でもう一度開いてください");
  return hit.json();
}

export async function isSaved(m) {
  const c = await (await store()).open(cacheName(m));
  for (const p of m.parts) if (!(await c.match(key(p.file)))) return false;
  return true;
}

/** 保存済みの分は飛ばし、足りない分だけ取る。途中で切れても続きから再開できる。 */
export async function saveModel(base, m, onProgress) {
  const c = await (await store()).open(cacheName(m));
  let done = 0;
  for (const p of m.parts) {
    const url = new URL(`model/${p.file}`, base);
    if (await c.match(key(p.file))) { done += p.bytes; onProgress(done, m.bytes); continue; }
    const before = done;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`モデルを取れませんでした（${res.status}）`);
    const bytes = await readAll(res, (n) => { done += n; onProgress(Math.min(done, m.bytes), m.bytes); });
    done = before + p.bytes;
    if (hex(await crypto.subtle.digest("SHA-256", bytes)) !== p.sha256) throw new Error("モデルが途中で壊れました。もう一度押してください");
    await c.put(key(p.file), new Response(bytes, { headers: { "content-type": "application/octet-stream" } }));
  }
  const st = await store();
  for (const k of await st.keys()) if (k.startsWith("seapara-model-") && k !== cacheName(m)) await st.delete(k);
}

export async function loadModel(m) {
  const c = await (await store()).open(cacheName(m));
  const out = new Uint8Array(m.bytes);
  let o = 0;
  for (const p of m.parts) {
    const hit = await c.match(key(p.file));
    if (!hit) throw new Error("モデルがまだ保存されていません");
    out.set(new Uint8Array(await hit.arrayBuffer()), o);
    o += p.bytes;
  }
  if (o !== m.bytes) throw new Error("モデルの大きさが合いません");
  return out;
}
