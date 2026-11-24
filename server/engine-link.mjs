import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { ENGINE_PORT, HOST } from './split.mjs';
import { ROOT } from './storage.mjs';

/**
 * The studio service's view of the engine service: its output status (polled, cached
 * for synchronous readers such as stats), and commands (stop the stream, run or park the
 * engine browser). In development and tests it starts the engine as a child process;
 * installed, the engine is its own systemd service.
 *
 * Engine updates: the engine keeps running the code it started with. When the code on
 * disk is newer and nothing has been live for a while, the studio restarts the engine
 * service so it picks the update up (only when installed as a user service).
 */

const POLL_MS = 2000;
const UPDATE_IDLE_MS = Number(process.env.VSTREAM_ENGINE_UPDATE_IDLE_MS) || 2 * 60_000; // nothing live for this long
const BUSY = new Set(['connecting', 'starting', 'live', 'reconnecting', 'stopping']);

export function createEngineLink({ token, spawnChild = false, devFlag = false, onChange, codeVersion, unit = process.env.VSTREAM_ENGINE_UNIT || 'vstream-engine.service' }) {
  const base = `http://${HOST}:${ENGINE_PORT}`;
  let last = { output: { state: 'idle' }, active: false, engine: { state: 'down' }, version: null };
  let reachable = false;
  let idleSince = Date.now();
  let child = null;

  async function call(method, pathname, body) {
    const r = await fetch(`${base}/internal/${pathname}`, {
      method,
      headers: { 'x-vstream-token': token, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Engine returned ${r.status}.`);
    return data;
  }

  async function poll() {
    try {
      const s = await call('GET', 'status');
      const changed = JSON.stringify(s.output) !== JSON.stringify(last.output) || !reachable;
      last = s;
      reachable = true;
      if (BUSY.has(s.output.state)) idleSince = Date.now();
      if (changed) onChange?.();
      maybeUpdate();
    } catch {
      if (reachable) { reachable = false; onChange?.(); }
    }
  }
  setInterval(poll, POLL_MS).unref();
  void poll();

  function startChild() {
    child = spawn(process.execPath, [path.join(ROOT, 'server/engine-main.mjs'), ...(devFlag ? ['--dev'] : [])], { stdio: 'inherit', env: process.env });
    child.on('exit', (code) => {
      child = null;
      if (!stopping) { console.error(`[studio] engine service exited (${code}); restarting it`); setTimeout(startChild, 2000); }
    });
  }
  let stopping = false;
  if (spawnChild) startChild();

  /** Under systemd: restart the engine service onto newer code, only while nothing streams. */
  let updating = false;
  function maybeUpdate() {
    if (spawnChild || updating || !process.env.INVOCATION_ID) return;
    const v = last.version;
    if (!v?.commit || !codeVersion()?.commit || v.commit === codeVersion().commit) return;
    if (BUSY.has(last.output.state) || last.active || Date.now() - idleSince < UPDATE_IDLE_MS) return;
    updating = true;
    console.log(`[studio] updating the engine ${v.commit} → ${codeVersion().commit} (nothing is live)`);
    execFile('systemctl', ['--user', 'restart', unit], (err) => {
      if (err) console.error('[studio] engine update failed:', err.message);
      setTimeout(() => { updating = false; }, 60_000);
    });
  }

  return {
    /** Last known output status (as the engine reports it). */
    status: () => last.output,
    active: () => reachable && last.active,
    reachable: () => reachable,
    /** The engine's code version, and whether a newer one waits for the stream to end. */
    version: () => last.version,
    engineInfo: () => (reachable ? last.engine : { state: 'down', error: 'The engine service is not running.' }),
    stop: (reason = 'user') => call('POST', 'stop', { reason }),
    setWanted: (wanted) => call('POST', 'engine', { wanted }),
    refresh: poll,
    shutdown() {
      stopping = true;
      child?.kill('SIGTERM');
    },
  };
}
