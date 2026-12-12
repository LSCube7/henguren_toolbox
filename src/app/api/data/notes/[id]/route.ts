import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import manifest from "@/assets/js/notes/manifest.json";
import history from "@/assets/js/notes/history.json";

export const runtime = "nodejs";

const entries = [
  ...manifest.map((entry) => ({ ...entry, file: `${entry.id}.json` })),
  ...history.map((entry: { id: string; version: number }) => ({ ...entry, file: `${entry.id}.v${entry.version}.json` }))
];

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const requestedVersion = new URL(request.url).searchParams.get("v");
  const entry = entries.find((item) => item.id === id && String(item.version) === requestedVersion);
  if (!entry) {
    const known = entries.some((item) => item.id === id);
    return NextResponse.json({ error: known ? "Unsupported notes pack version." : "Unknown notes pack." }, { status: known ? 400 : 404 });
  }

  const notesDirectory = path.join(process.cwd(), "src", "assets", "js", "notes");
  const resolvedNotesDirectory = path.resolve(notesDirectory);
  const filePath = path.resolve(resolvedNotesDirectory, entry.file);
  if (!filePath.startsWith(`${resolvedNotesDirectory}${path.sep}`)) {
    return NextResponse.json({ error: "Unknown notes pack." }, { status: 404 });
  }
  let content: string;
  try {
    content = await readFile(filePath, "utf8");
  } catch {
    return NextResponse.json({ error: "Notes pack is unavailable." }, { status: 500 });
  }

  return new Response(content, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}
