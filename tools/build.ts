// static/ と licenses/ を dist/ に写す。中身が変わったら 保存先の名前も変わるようにする。
const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);
const files: { path: string; bytes: Uint8Array<ArrayBuffer> }[] = [];
async function walk(dir: URL, prefix: string) {
  for await (const e of Deno.readDir(dir)) {
    if (e.isDirectory) await walk(new URL(`${e.name}/`, dir), `${prefix}${e.name}/`);
    else files.push({ path: prefix + e.name, bytes: await Deno.readFile(new URL(e.name, dir)) });
  }
}
await walk(new URL("static/", root), "");
await walk(new URL("licenses/", root), "licenses/");
files.sort((a, b) => (a.path < b.path ? -1 : 1));
let seed = "";
for (const f of files) {
  if (f.path.startsWith("model/") || f.path.startsWith("licenses/")) continue;
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", f.bytes));
  seed += f.path + h.toHex();
}
const version = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed))).toHex().slice(0, 10);
await Deno.remove(dist, { recursive: true }).catch(() => {});
for (const f of files) {
  const to = new URL(f.path, dist);
  await Deno.mkdir(new URL(".", to), { recursive: true });
  const mark = f.path === "shell.js" ? 'shell-dev"' : f.path === "sw.js" ? 'save=dev"' : "";
  if (mark) {
    const s = new TextDecoder().decode(f.bytes);
    if (s.split(mark).length !== 2) throw new Error(`${f.path} に版の置き場がありません`);
    await Deno.writeTextFile(to, s.replace(mark, mark.replace("dev", version)));
  } else await Deno.writeFile(to, f.bytes);
}
console.log(`dist: ${files.length} files, version ${version}`);
