import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@1";
import { decodeEmbeddings, dot, normalize, rank, Smoother, verdict } from "../static/classify.js";

const emb = (rows: number[][], calibration = {}) => {
  const f = new Float32Array(rows.flatMap((r) => [...normalize(r)]));
  return decodeEmbeddings({
    dim: rows[0].length, order: rows.map((_, i) => `s${i}`), calibration,
    data: btoa(String.fromCharCode(...new Uint8Array(f.buffer))),
  });
};

Deno.test("いちばん近い種が先頭に来て、割合の合計は1", () => {
  const e = emb([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  const r = rank(normalize([0.1, 0.9, 0.2]), e, { top: 3 });
  assertEquals(r.items[0].sci, "s1");
  assertAlmostEquals(r.items.reduce((a, x) => a + x.p, 0), 1, 1e-6);
  assertEquals(verdict(r), "sure");
});

Deno.test("どれにも似ていなければ、当てはまらないと言う", () => {
  const e = emb([[1, 0, 0], [0, 1, 0]]);
  assertEquals(verdict(rank(normalize([0.1, 0.1, 1]), e, { minSim: 0.3 })), "none");
});

Deno.test("差が小さいときは迷っていると言う", () => {
  const e = emb([[1, 0], [1, 0.001], [1, -0.001], [1, 0.002]]);
  assertEquals(verdict(rank(normalize([1, 0]), e)), "unsure");
});

Deno.test("平均は同じものなら混ぜ、別のものなら捨てる", () => {
  const s = new Smoother({ keep: 0.5, reset: 0.7 });
  s.push(normalize([1, 0]));
  const v = s.push(normalize([1, 0.5]));
  assert(v[1] > 0 && v[1] < normalize([1, 0.5])[1]);
  assertAlmostEquals(dot(v, v), 1, 1e-6);
  assertEquals([...s.push(normalize([0, 1]))], [0, 1]);
});

Deno.test("species.json と prompts.json の並びが一致し、出典がすべてある", async () => {
  const read = async (p: string) => JSON.parse(await Deno.readTextFile(new URL(p, import.meta.url)));
  const { species, sources } = await read("../static/species.json");
  const prompts = await read("../data/prompts.json");
  assertEquals(species.map((s: { sci: string }) => s.sci), prompts.map((p: { sci: string }) => p.sci));
  for (const s of species) {
    assert(s.ja && s.area && s.src.length);
    for (const k of s.src) assert(sources[k], k);
  }
  assertEquals(new Set(species.map((s: { ja: string }) => s.ja)).size, species.length);
});

Deno.test("種で迷っても、仲間の割合は足し合わせる", () => {
  const e = emb([[1, 0.01, 0], [1, -0.01, 0], [0, 0, 1]]);
  const r = rank(normalize([1, 0, 0]), e, { kindOf: (s: string) => (s === "s2" ? "鳥" : "魚") });
  assertEquals(r.kind, "魚");
  assert(r.kindP > 0.99);
  assertEquals(verdict(r), "maybe");
});
