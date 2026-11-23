import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './storage.mjs';

/**
 * Which vStream is this? The version number comes from package.json, its name
 * from the newest CHANGELOG.md entry ("## 0.5.0 — Version in the top bar
 * (2026-11-23)"), and the commit from git. Read once at startup (what is
 * running) and again on request (what is on disk), so the studio can say when
 * a newer version is built and waiting for a restart.
 */
export function readVersion() {
  let version = '0.0.0';
  let name = '';
  let date = '';
  try { version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch { /* keep default */ }
  try {
    const m = /^##\s+v?([\d.]+)\s+[—–-]\s+(.+?)(?:\s+\((\d{4}-\d\d-\d\d)\))?\s*$/m.exec(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'));
    if (m && m[1] === version) [name, date] = [m[2], m[3] || ''];
  } catch { /* no changelog */ }
  let commit = '';
  try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a git checkout */ }
  return { version, name, date, commit };
}

const running = { ...readVersion(), startedAt: Date.now() };

export function versionStatus() {
  const onDisk = readVersion();
  return { running, onDisk, updateWaiting: onDisk.version !== running.version || onDisk.commit !== running.commit };
}
