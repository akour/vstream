import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, RECORDING_DIR, readJson, writeJson } from './storage.mjs';

/**
 * Program output: studio → WebSocket → FFmpeg → RTMP (or a local test file).
 *
 * The studio sends a light H.264 intermediate ('H' + uint32 slot + Annex B
 * access unit, one slot per 1/30 s of real time) and the mixer's audio as raw
 * PCM ('A' + s16le stereo 48 kHz). FFmpeg encodes it once more (VAAPI/NVENC/
 * x264) into H.264/AAC FLV. Video frames are wrapped in IVF with a timestamp per
 * frame, so gaps stay gaps in time and FFmpeg's constant-rate output holds the
 * previous frame there.
 *
 * A stream ends ONLY when the user ends it: "End stream" in vStream (the
 * studio's 'stop' message), or ending the broadcast on YouTube (onExternalEnd).
 * Everything else is survived:
 *  - The studio window reloads, closes or crashes: the session keeps running and
 *    keeps the feed alive with the last keyframe and silence until the studio
 *    reconnects (it does so by itself when it opens again).
 *  - FFmpeg exits or the RTMP connection drops/stalls: FFmpeg is restarted to
 *    the same destination, over and over, until it is back.
 *  - The backend itself restarts (crash, update): the session is persisted and
 *    resumed on startup — unless the machine was rebooted/powered off since,
 *    which ends it.
 *  - The laptop won't suspend (lid, idle) while a session runs.
 */

const FPS = 30;
const FRAME_MS = 1000 / FPS;
const PCM_BYTES_PER_MS = (48000 * 2 * 2) / 1000;
const HOLD_AFTER_MS = 1000; // no studio video for this long → keep the feed alive ourselves
const STALL_MS = 20_000; // FFmpeg running but no progress → restart it
const RETRY_MS = [1000, 2000, 3000, 5000, 10_000];
const SESSION_FILE = 'live-session.json';
const HOLD_FRAME = path.join(DATA_DIR, 'live-hold.h264');

/** IVF file header: H.264, timebase 1/fps. */
function ivfHeader(w, h, fps) {
  const b = Buffer.alloc(32);
  b.write('DKIF', 0);
  b.writeUInt16LE(0, 4);
  b.writeUInt16LE(32, 6);
  b.write('H264', 8);
  b.writeUInt16LE(w, 12);
  b.writeUInt16LE(h, 14);
  b.writeUInt32LE(fps, 16); // timebase denominator
  b.writeUInt32LE(1, 20); // timebase numerator
  return b;
}
function ivfFrameHeader(size, pts) {
  const b = Buffer.alloc(12);
  b.writeUInt32LE(size, 0);
  b.writeBigUInt64LE(BigInt(pts), 4);
  return b;
}

/** NAL unit types in an Annex B access unit. */
function nalTypes(au) {
  const types = new Set();
  for (let i = 0; i + 3 < au.length; i++) {
    if (au[i] === 0 && au[i + 1] === 0 && au[i + 2] === 1) {
      types.add(au[i + 3] & 0x1f);
      i += 3;
    }
  }
  return types;
}

const STATS = /frame=\s*(\d+)\s+fps=\s*([\d.]+).*?time=\s*(\S+)\s+bitrate=\s*(\S+).*?speed=\s*([\d.]+)x/;

function videoArgs(encoder, kbps, w, h) {
  const rate = [`-b:v`, `${kbps}k`, `-maxrate`, `${kbps}k`, `-bufsize`, `${kbps * 2}k`];
  const gop = ['-g', '60', '-keyint_min', '60'];
  const scale = `scale=${w}:${h}:flags=lanczos`;
  switch (encoder) {
    case 'h264_nvenc':
      return ['-vf', `${scale},format=yuv420p`, '-c:v', 'h264_nvenc', '-rc', 'cbr', ...rate, ...gop];
    case 'h264_vaapi':
      return ['-vf', `${scale},format=nv12,hwupload`, '-c:v', 'h264_vaapi', ...rate, ...gop];
    default:
      return ['-vf', `${scale},format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-profile:v', 'high',
        ...rate, ...gop, '-sc_threshold', '0'];
  }
}

/** Output picture size: quality is the long side; the stage is vertical (9:16) unless landscape. */
export function outputSize(settings) {
  const long = settings.quality === 1920 ? 1920 : 1280;
  const short = (long * 9) / 16;
  return settings.orientation === 'landscape' ? [long, short] : [short, long];
}

/** Audio always arrives on pipe:3 (studio PCM, or silence the backend fills in). */
export function buildFfmpegArgs(settings, target, { fps = FPS } = {}) {
  const [w, h] = outputSize(settings);
  return [
    '-hide_banner', '-loglevel', 'error', '-stats', '-nostdin',
    ...(settings.encoder === 'h264_vaapi' ? ['-vaapi_device', '/dev/dri/renderD128'] : []),
    // H.264 in IVF: each frame's timestamp is its 1/30 s slot (gaps = held frames).
    '-thread_queue_size', '1024', '-f', 'ivf', '-i', 'pipe:0',
    '-f', 's16le', '-ar', '48000', '-ac', '2', '-thread_queue_size', '4096', '-i', 'pipe:3',
    '-map', '0:v:0', '-map', '1:a:0',
    ...videoArgs(settings.encoder, settings.videoBitrateKbps, w, h),
    '-r', String(fps), '-vsync', 'cfr',
    // Same audio handling as Deck Studio's relay: AAC with timestamp correction.
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-af', 'aresample=async=1000:first_pts=0',
    '-f', 'flv', target,
  ];
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function bootId() {
  return (await fs.readFile('/proc/sys/kernel/random/boot_id', 'utf8').catch(() => '')).trim();
}

/** Keeps the laptop from suspending (lid, idle timer) while a stream runs. */
function inhibitSleep() {
  try {
    const p = spawn('systemd-inhibit', ['--what=sleep:idle:handle-lid-switch', '--who=vStream', '--why=Live stream running', '--mode=block', 'tail', `--pid=${process.pid}`, '-f', '/dev/null'] /* also ends if the backend dies */, { stdio: 'ignore' });
    p.on('error', () => {});
    return () => { try { p.kill(); } catch { /* gone */ } };
  } catch {
    return () => {};
  }
}

/**
 * resolveTarget('youtube' | 'rtmp') → { target, redact } (server-side: the key never reaches the browser).
 * hooks.onLive(meta): first time FFmpeg is sending in this session (YouTube: create + start the broadcast).
 * hooks.onUserStop(meta): the user ended the stream in vStream (YouTube: end the broadcast).
 */
export function createIngest({ resolveTarget, hooks = {} }) {
  let session = null;
  let last = null; // status of the last finished session, until the next one starts

  function status() {
    const s = session;
    if (!s) return last ?? { state: 'idle' };
    return {
      state: s.state,
      destination: s.destination,
      startedAt: s.startedAt,
      stats: s.stats,
      error: s.error,
      file: s.file ? path.basename(s.file) : undefined,
      studio: !!s.studio,
      holding: s.holding,
      restarts: s.restarts,
    };
  }
  const sendStudio = (s, msg) => { if (s.studio?.readyState === 1) s.studio.send(JSON.stringify(msg)); };
  const push = (s) => sendStudio(s, { type: 'status', status: status() });

  function persist(s) {
    if (s.stopping) return;
    writeJson(SESSION_FILE, { bootId: s.bootId, destination: s.destination, startedAt: s.startedAt, meta: s.meta, wentLive: s.wentLive, orientation: s.settings.orientation }, 0o600)
      .catch((e) => console.error('[output] could not save session', e.message));
  }

  // ---- FFmpeg (re)starts ----
  async function launch(s) {
    if (s.stopping) return;
    let target, redact;
    try {
      if (s.destination === 'file') s.file = target = path.join(RECORDING_DIR, `test-${stamp()}.flv`); // a new file per (re)start
      else ({ target, redact } = await resolveTarget(s.destination));
    } catch (e) {
      s.error = e.message;
      return retry(s);
    }
    if (s.stopping) return;
    const proc = spawn('ffmpeg', buildFfmpegArgs(s.settings, target), { stdio: ['pipe', 'ignore', 'pipe', 'pipe'] });
    const p = { proc, audio: proc.stdio[3], t0: Date.now(), lastPts: -1, audioBytes: 0, needKey: true, offset: null, progressAt: Date.now() };
    s.p = p;
    const [outW, outH] = outputSize(s.settings);
    proc.stdin.on('error', () => {}); // EPIPE if FFmpeg dies first; handled by 'exit'
    p.audio?.on('error', () => {});
    proc.stdin.write(ivfHeader(outW, outH, FPS));
    if (s.holdFrame) writeFrame(s, s.holdFrame, 0, true); // something to show right away
    sendStudio(s, { type: 'keyframe' });

    let errBuf = '';
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      for (const line of (errBuf + chunk).split(/[\r\n]+/).slice(0, -1)) {
        const m = STATS.exec(line);
        if (m) {
          const frame = +m[1];
          if (!s.stats || frame !== s.lastFrame) p.progressAt = Date.now();
          s.lastFrame = frame;
          s.stats = { frame, fps: +m[2], time: m[3], bitrate: m[4], speed: +m[5] };
          if (s.state !== 'live' && !s.stopping && frame > 0) {
            s.state = 'live';
            s.error = '';
            s.retry = 0;
            if (!s.wentLive) {
              s.wentLive = true;
              persist(s);
              Promise.resolve(hooks.onLive?.(s.meta, s.destination)).catch((e) => console.error('[output] onLive', e));
            }
          }
        } else if (line.trim()) {
          s.error = redact ? line.replaceAll(redact, '***').slice(0, 300) : line.slice(0, 300);
        }
      }
      errBuf = (errBuf + chunk).split(/[\r\n]+/).pop() ?? '';
    });
    proc.on('error', (e) => { s.error = `Could not start FFmpeg: ${e.message}`; });
    proc.on('exit', (code) => {
      if (s.p === p) s.p = null;
      if (s.stopping) return finished(s, code);
      console.error(`[output] FFmpeg exited (${code}) while live: ${s.error || 'no message'} — restarting`);
      if (!s.error) s.error = `FFmpeg exited with code ${code}.`;
      retry(s);
    });
  }

  function retry(s) {
    if (s.stopping) return;
    s.state = 'reconnecting';
    s.restarts++;
    const ms = RETRY_MS[Math.min(s.retry++, RETRY_MS.length - 1)];
    clearTimeout(s.retryTimer);
    s.retryTimer = setTimeout(() => launch(s), ms);
    push(s);
  }

  function writeFrame(s, au, pts, isKey) {
    const p = s.p;
    if (!p || !p.proc.stdin.writable) return;
    if (p.needKey && !isKey) return; // a fresh FFmpeg must start on a keyframe
    if (pts <= p.lastPts) return;
    p.needKey = false;
    p.lastPts = pts;
    p.proc.stdin.write(ivfFrameHeader(au.length, pts));
    p.proc.stdin.write(au);
  }
  const wallSlot = (p) => Math.floor((Date.now() - p.t0) / FRAME_MS);

  function writeAudio(s, pcm) {
    const p = s.p;
    if (!p?.audio?.writable) return;
    p.audio.write(pcm);
    p.audioBytes += pcm.length;
  }

  // ---- keep-alive while the studio is away or frozen ----
  function keepAlive(s) {
    const p = s.p;
    if (!p) return;
    const now = Date.now();
    // Video: repeat the last keyframe a few times a second; FFmpeg's CFR output fills in.
    const holding = now - s.videoAt > HOLD_AFTER_MS;
    if (holding !== s.holding) { s.holding = holding; push(s); }
    if (holding && s.holdFrame && now - (p.holdAt || 0) >= 250) {
      p.holdAt = now;
      p.offset = null; // re-sync when the studio's frames come back
      writeFrame(s, s.holdFrame, Math.max(p.lastPts + 1, wallSlot(p)), true);
    }
    // Audio: top up with silence to real time when the studio isn't sending any.
    if (now - s.audioAt > 300) {
      const due = Math.floor((now - p.t0) * PCM_BYTES_PER_MS / 4) * 4 - p.audioBytes;
      if (due > 0) writeAudio(s, Buffer.alloc(Math.min(due, PCM_BYTES_PER_MS * 1000)));
    }
    // FFmpeg alive but stuck (e.g. a dead RTMP connection): restart it.
    if (now - p.progressAt > STALL_MS) {
      console.error('[output] FFmpeg made no progress for 20 s — restarting it');
      s.error = 'The connection to the destination stalled; reconnecting.';
      p.progressAt = now;
      p.proc.kill('SIGKILL');
    }
  }

  function onVideo(s, slot, au) {
    s.videoAt = Date.now();
    const isKey = nalTypes(au).has(5);
    if (isKey) {
      s.holdFrame = Buffer.from(au);
      if (Date.now() - (s.holdSavedAt || 0) > 10_000) { // for resuming after a backend restart
        s.holdSavedAt = Date.now();
        fs.writeFile(HOLD_FRAME, s.holdFrame, { mode: 0o600 }).catch(() => {});
      }
    }
    const p = s.p;
    if (!p) return;
    if (p.offset === null || p.offsetStudio !== s.studio) {
      p.offset = Math.max(p.lastPts + 1, wallSlot(p)) - slot;
      p.offsetStudio = s.studio;
    }
    writeFrame(s, au, slot + p.offset, isKey);
  }

  // ---- lifecycle ----
  function create({ destination, settings, meta, restored = null }) {
    last = null;
    const s = (session = {
      state: 'starting', destination, settings, meta, startedAt: restored?.startedAt ?? Date.now(),
      bootId: '', stats: null, error: '', file: undefined, studio: null, holding: false, restarts: 0, retry: 0,
      wentLive: !!restored?.wentLive, p: null, holdFrame: restored?.holdFrame ?? null, videoAt: Date.now(), audioAt: 0, stopping: false,
    });
    s.uninhibit = inhibitSleep();
    s.ticker = setInterval(() => push(s), 1000);
    s.keeper = setInterval(() => keepAlive(s), 50);
    bootId().then((id) => { s.bootId = id; persist(s); });
    launch(s);
    return s;
  }

  /** Ends the session for good. reason: 'user' (End stream in vStream) or 'external' (ended on YouTube). */
  function stop(reason = 'user') {
    const s = session;
    if (!s || s.stopping) return;
    s.stopping = true;
    s.stopReason = reason;
    s.state = 'stopping';
    clearTimeout(s.retryTimer);
    fs.rm(path.join(DATA_DIR, SESSION_FILE), { force: true }).catch(() => {});
    fs.rm(HOLD_FRAME, { force: true }).catch(() => {});
    push(s);
    const p = s.p;
    if (!p) return finished(s, 0);
    p.proc.stdin.end();
    p.audio?.end();
    setTimeout(() => p.proc.kill('SIGTERM'), 4000).unref();
    setTimeout(() => p.proc.kill('SIGKILL'), 8000).unref();
  }

  function finished(s, code) {
    if (s.done) return;
    s.done = true;
    clearInterval(s.ticker);
    clearInterval(s.keeper);
    s.uninhibit();
    s.state = s.stats || code === 0 ? 'stopped' : 'failed';
    if (s.stopReason === 'external') s.error = 'The broadcast was ended on YouTube.';
    else if (s.state === 'stopped') s.error = '';
    if (session === s) session = null;
    last = snapshot(s);
    if (s.studio?.readyState === 1) {
      s.studio.send(JSON.stringify({ type: 'status', status: last }));
      s.studio.send(JSON.stringify({ type: 'ended' }));
      s.studio.close();
    }
    if (s.stopReason === 'user') Promise.resolve(hooks.onUserStop?.(s.meta, s.destination)).catch((e) => console.error('[output] onUserStop', e));
  }
  const snapshot = (s) => ({ state: s.state, destination: s.destination, startedAt: s.startedAt, stats: s.stats, error: s.error, file: s.file ? path.basename(s.file) : undefined });

  /**
   * One studio connection. Starts a session (start=true) or rejoins the running
   * one. A newer studio connection replaces an older one (e.g. after a reload).
   */
  function attach(ws, { start, destination, settings, meta } = {}) {
    let s = session;
    if (!s) {
      if (!start) {
        ws.send(JSON.stringify({ type: 'none' }));
        ws.close();
        return;
      }
      s = create({ destination, settings, meta });
    }
    if (s.studio && s.studio !== ws) {
      const old = s.studio;
      s.studio = null;
      try { old.send(JSON.stringify({ type: 'replaced' })); old.close(); } catch { /* gone */ }
    }
    s.studio = ws;
    push(s);
    sendStudio(s, { type: 'keyframe' });

    ws.on('message', (data, isBinary) => {
      if (s.done || s.studio !== ws) return;
      if (isBinary) {
        if (s.stopping || !data.length) return;
        if (data[0] === 0x48 && data.length > 5) onVideo(s, data.readUInt32BE(1), data.subarray(5)); // 'H'
        else if (data[0] === 0x41) { // 'A'
          s.audioAt = Date.now();
          writeAudio(s, data.subarray(1));
        }
        return;
      }
      try {
        if (JSON.parse(String(data)).type === 'stop') stop('user');
      } catch { /* ignore malformed control messages */ }
    });
    // The studio going away does NOT end the stream; it reconnects when it opens again.
    ws.on('close', () => {
      if (s.studio === ws) { s.studio = null; push(s); }
    });
  }

  /**
   * On backend startup: resume a session that was running when the backend
   * stopped, if the machine wasn't rebooted since. Returns 'resumed', 'ended'
   * (rebooted/powered off: caller ends the broadcast) or null.
   */
  async function restore(loadSettings) {
    const rec = await readJson(SESSION_FILE, null);
    if (!rec) return null;
    if (!rec.bootId || rec.bootId !== (await bootId())) {
      await fs.rm(path.join(DATA_DIR, SESSION_FILE), { force: true });
      await fs.rm(HOLD_FRAME, { force: true });
      return { result: 'ended', rec };
    }
    const holdFrame = await fs.readFile(HOLD_FRAME).catch(() => null);
    console.log('[output] resuming the stream that was running before the restart');
    create({ destination: rec.destination, settings: { ...(await loadSettings()), orientation: rec.orientation }, meta: rec.meta, restored: { startedAt: rec.startedAt, wentLive: rec.wentLive, holdFrame } });
    return { result: 'resumed', rec };
  }

  return { attach, status, stop, restore, active: () => !!session && !session.stopping, resolveTargetOnce: (d) => resolveTarget(d) };
}
