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
  const target = path.join(DATA_DIR, file);
  let text;
  try {
    text = await fs.readFile(target, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') console.error(`[storage] could not read ${file}: ${e.message}`);
    return fallback;
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    // Keep the damaged file for recovery instead of letting the next save overwrite it.
    const keep = `${target}.broken-${Date.now()}`;
    await fs.copyFile(target, keep).catch(() => {});
    console.error(`[storage] ${file} is damaged (${e.message}); kept a copy as ${path.basename(keep)}`);
    return fallback;
  }
}

/**
 * Atomic write: temp file + rename, so a crash never leaves half a file.
 * Writes to the same file run one after another, each with its own temp file:
 * two saves at the same moment used to share one temp file and mix their
 * contents (that is how youtube.json lost the YouTube sign-in).
 */
const queues = new Map(); // target -> promise of the last queued write
let tmpSeq = 0;
export function writeJson(file, value, mode = 0o644) {
  const target = path.join(DATA_DIR, file);
  const text = JSON.stringify(value, null, 2); // snapshot now: later changes belong to the next save
  const run = async () => {
    const tmp = `${target}.${process.pid}.${++tmpSeq}.tmp`;
    try {
      await fs.writeFile(tmp, text, { mode });
      await fs.rename(tmp, target);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
  };
  const next = (queues.get(target) || Promise.resolve()).then(run, run);
  queues.set(target, next);
  next.finally(() => { if (queues.get(target) === next) queues.delete(target); }).catch(() => {});
  return next;
}
