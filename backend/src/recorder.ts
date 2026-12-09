// Appends every incoming event to data/events-YYYY-MM-DD.jsonl, one JSON object per line.
// Use it to capture REAL events so detector tests, tombstones and the demo have real data.
// data/ is in .gitignore. Never record or serve fabricated events as real.
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

const dir = path.resolve(process.cwd(), "data");

export async function record(kind: string, payload: unknown) {
  const now = new Date();
  const file = path.join(dir, `events-${now.toISOString().slice(0, 10)}.jsonl`);
  await mkdir(dir, { recursive: true });
  await appendFile(file, JSON.stringify({ recorded_at: now.toISOString(), kind, payload }) + "\n");
}
