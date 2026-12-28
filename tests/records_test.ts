import { assertEquals } from "jsr:@std/assert@1";
import { fileName, groupRecords, toName } from "../static/records.js";

const rec = (id: string, at: number, sci: string | null, name: string | null = null) =>
  ({ id, at, sci, name, candidates: [], thumb: new ArrayBuffer(0) });
const names: Record<string, string> = { s1: "マイワシ", s2: "マンボウ" };
const nameOf = (s: string) => names[s];

Deno.test("記録を生き物ごとにまとめ、名前がまだの写真は分ける", () => {
  const g = groupRecords([rec("e", 5, "s2"), rec("d", 4, null), rec("c", 3, "s1"), rec("b", 2, "s2"), rec("a", 1, null, "ナゾの魚")], nameOf);
  assertEquals(g.unnamed.map((r) => r.id), ["d"]);
  assertEquals(g.found.map((f) => [f.name, f.records.map((r) => r.id).join("")]), [["マンボウ", "eb"], ["マイワシ", "c"], ["ナゾの魚", "a"]]);
});

Deno.test("一覧から外れた生き物の記録も、控えておいた名前で残る", () => {
  assertEquals(groupRecords([rec("a", 1, "gone", "昔の名前")], nameOf).found[0].name, "昔の名前");
});

Deno.test("手入力でも、一覧にある名前ならその生き物として記録する", () => {
  const list = [{ ja: "マイワシ", sci: "s1" }];
  assertEquals(toName(" マイワシ ", list), { sci: "s1", name: "マイワシ" });
  assertEquals(toName("まいわし", list), { sci: "s1", name: "マイワシ" });
  assertEquals(toName("ナゾの魚", list), { sci: null, name: "ナゾの魚" });
  assertEquals(toName("  ", list), { sci: null, name: null });
});

Deno.test("書き出すファイル名に使えない文字を入れない", () => {
  const at = new Date(2026, 11, 28, 9, 5).getTime();
  assertEquals(fileName("A/B: C", at), "シーパラ_A_B_C_20261228-0905.jpg");
  assertEquals(fileName(null, at), "シーパラ_名前はまだ_20261228-0905.jpg");
});
