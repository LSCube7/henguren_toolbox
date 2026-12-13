import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import manifest from "@/assets/js/english/manifest.json";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const version = new URL(request.url).searchParams.get("v");
  const entry = [...manifest.packs, ...manifest.history].find(
    pack => pack.id === id && String(pack.version) === version
  );
  if (!entry) return Response.json({ error: "ENGLISH_VERSION_NOT_FOUND" }, { status: 404 });

  // Only manifest entries can become filenames, including archived releases.
  const directory = path.join(process.cwd(), "src", "assets", "js", "english");
  try {
    const bytes = await readFile(path.join(directory, `${entry.id}.v${entry.version}.json`));
    if (bytes.length !== entry.bytes || createHash("sha256").update(bytes).digest("hex") !== entry.sha256) {
      return Response.json({ error: "ENGLISH_PACK_INVALID" }, { status: 500 });
    }
    return new Response(new Uint8Array(bytes), {
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" }
    });
  } catch {
    return Response.json({ error: "ENGLISH_PACK_UNAVAILABLE" }, { status: 503 });
  }
}
