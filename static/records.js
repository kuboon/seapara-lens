// 撮った写真と、見つけた生き物の記録。端末の IndexedDB だけに置き、外には送らない。
// 一覧を軽く開けるよう、小さな絵（thumb）は記録と一緒に、元の写真は別の置き場に入れる。
// Blob のままでは読み出せなくなる iPhone があるので、ArrayBuffer にして入れる。

/**
 * @typedef {{ id: string, at: number, sci: string | null, name: string | null,
 *   candidates: { sci: string, p: number }[], thumb: ArrayBuffer }} Rec
 * sci は一覧にある生き物。name は選んだときの名前で、一覧にない生き物はこれだけを持つ。どちらも null なら名前はまだ。
 */

function open() {
  return new Promise((ok, ng) => {
    const r = indexedDB.open("seapara-records", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("records", { keyPath: "id" });
      r.result.createObjectStore("photos");
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ng(r.error);
  });
}
/** 書き込みは、端末に入り終わった合図（oncomplete）まで待ってから成功とする。 */
async function tx(mode, f) {
  const db = await open();
  try {
    return await new Promise((ok, ng) => {
      const t = db.transaction(["records", "photos"], mode);
      const r = f(t.objectStore("records"), t.objectStore("photos"));
      t.oncomplete = () => ok(r?.result);
      t.onerror = t.onabort = () =>
        ng(t.error?.name === "QuotaExceededError" ? new Error("端末の空き容量が足りません") : t.error ?? new Error("端末に書き込めませんでした"));
    });
  } finally { db.close(); }
}

/** @returns {Promise<Rec[]>} 新しい順 */
export const allRecords = async () => (await tx("readonly", (r) => r.getAll())).sort((a, b) => b.at - a.at);
export const addRecord = (rec, photo) => tx("readwrite", (r, p) => { r.add(rec); p.add(photo, rec.id); });
export const putRecord = (rec) => tx("readwrite", (r) => { r.put(rec); });
export const deleteRecord = (id) => tx("readwrite", (r, p) => { r.delete(id); p.delete(id); });
export const readPhoto = (id) => tx("readonly", (_, p) => p.get(id));

/**
 * 生き物ごとにまとめる。まとまりも中の写真も、新しい順。
 * @param {Rec[]} records 新しい順
 * @param {(sci: string) => string | undefined} nameOf
 * @returns {{ unnamed: Rec[], found: { name: string, records: Rec[] }[] }}
 */
export function groupRecords(records, nameOf) {
  const unnamed = [], found = new Map();
  for (const r of records) {
    const name = (r.sci && nameOf(r.sci)) || r.name;
    if (!name) { unnamed.push(r); continue; }
    if (!found.has(name)) found.set(name, { name, records: [] });
    found.get(name).records.push(r);
  }
  return { unnamed, found: [...found.values()] };
}

/** 「まんぼう」でも「マンボウ」が見つかるように、ひらがなをカタカナに、英字を小文字にそろえる。 @param {string} s */
export const plain = (s) => s.normalize("NFKC").trim().toLowerCase().replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));

/**
 * 選ばれた名前を記録に書ける形にする。手入力でも、一覧にある名前ならその生き物として扱う。
 * @param {string} text
 * @param {{ ja: string, sci: string }[]} species
 */
export function toName(text, species) {
  const name = text.trim();
  const hit = name && species.find((s) => plain(s.ja) === plain(name));
  return hit ? { sci: hit.sci, name: hit.ja } : { sci: null, name: name || null };
}

/**
 * ファイル名。例: シーパラ_マイワシ_20261228-1013.jpg
 * @param {string | null} name
 * @param {number} at
 */
export function fileName(name, at) {
  const d = new Date(at), z = (n) => String(n).padStart(2, "0");
  const safe = (name || "名前はまだ").replace(/[\\/:*?"<>|\s]+/g, "_");
  return `シーパラ_${safe}_${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}.jpg`;
}
