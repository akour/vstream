import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The installed desktop app keeps its data in ~/.local/share/vstream/data (set by its service).
export const DATA_DIR = process.env.VSTREAM_DATA_DIR ? path.resolve(process.env.VSTREAM_DATA_DIR) : path.join(ROOT, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const RECORDING_DIR = path.join(DATA_DIR, 'recordings');

export async function ensureDirs() {
  for (const dir of [DATA_DIR, UPLOAD_DIR, RECORDING_DIR]) await fs.mkdir(dir, { recursive: true });
}

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(path.join(DATA_DIR, file), 'utf8'));
  } catch {
    return fallback;
  }
}

/** Atomic write: temp file + rename, so a crash never leaves half a file. */
export async function writeJson(file, value, mode = 0o644) {
  const target = path.join(DATA_DIR, file);
  const tmp = `${target}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), { mode });
  await fs.rename(tmp, target);
}
