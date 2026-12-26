// 手元と Deno Deploy 用の配信サーバー。static/ をそのまま返す。
import { serveDir } from "jsr:@std/http@1/file-server";

const root = new URL("./static", import.meta.url).pathname;

export async function handler(req: Request): Promise<Response> {
  const res = await serveDir(req, { fsRoot: root, quiet: true });
  const h = new Headers(res.headers);
  h.set("cross-origin-opener-policy", "same-origin");
  h.set("cross-origin-embedder-policy", "require-corp");
  return new Response(res.body, { status: res.status, headers: h });
}

if (import.meta.main) Deno.serve({ port: Number(Deno.env.get("PORT") ?? 8000) }, handler);
