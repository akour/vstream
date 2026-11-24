import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './storage.mjs';

/**
 * vStream runs as two services (like Deck Studio's dashboard and media engine):
 *
 *   studio  (server/index.mjs, PORT)          the brain: studio page, scenes, settings,
 *           YouTube, chat, games, stats. Safe to restart or update at any time.
 *   engine  (server/engine-main.mjs, ENGINE_PORT)   makes the stream: the hidden engine
 *           browser, FFmpeg output, plugin pages, media layers. Only restarted when no
 *           stream is running.
 *
 * Both serve the same URLs to the pages they load: each one proxies the other's paths,
 * so a studio window and the engine page keep using plain same-origin paths. In the
 * cloud the engine moves to its own server and the studio talks to it the same way.
 */

export const STUDIO_PORT = Number(process.env.PORT) || 4400;
export const ENGINE_PORT = Number(process.env.ENGINE_PORT) || STUDIO_PORT + 1;
export const HOST = '127.0.0.1'; // both local only; other computers come through `tailscale serve`

/** Paths the engine service answers (the studio proxies them there). */
const ENGINE_HTTP = [/^\/api\/stream(\/|$)/, /^\/api\/media(\/|$)/, /^\/media\//, /^\/api\/diag$/, /^\/api\/engine$/, /^\/api\/plugins\/stats$/];
const ENGINE_WS = ['/ws/ingest', '/ws/plugin', '/ws/control'];
/** Paths the studio service answers that the engine page or plugin pages use (the engine proxies them). */
const STUDIO_HTTP = [/^\/api\//, /^\/oauth\//];
const STUDIO_WS = ['/ws/events'];

export const isEngineHttp = (p) => ENGINE_HTTP.some((r) => r.test(p));
export const isEngineWs = (p) => ENGINE_WS.includes(p);
export const isStudioHttp = (p) => !isEngineHttp(p) && STUDIO_HTTP.some((r) => r.test(p));
export const isStudioWs = (p) => STUDIO_WS.includes(p);

/** Shared secret for the two services' private API (/internal/…), created once, 0600. */
let tokenPromise = null;
export function internalToken() {
  tokenPromise ??= (async () => {
    const file = path.join(DATA_DIR, 'internal.token');
    try {
      const t = (await fs.readFile(file, 'utf8')).trim();
      if (t.length >= 32) return t;
    } catch { /* first run */ }
    const t = crypto.randomBytes(32).toString('base64url');
    await fs.writeFile(file, t, { mode: 0o600, flag: 'wx' }).catch(async () => {}); // the other service may have just written one
    return (await fs.readFile(file, 'utf8')).trim();
  })();
  return tokenPromise;
}

export function checkToken(given, token) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Requests must come from vStream's own pages: opened from this machine, or from another
 * computer through `tailscale serve` (its address is listed in VSTREAM_ORIGINS).
 * Any other website is refused.
 */
const EXTRA_ORIGINS = (process.env.VSTREAM_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
export function sameOrigin(req) {
  const origin = req.headers.origin || '';
  if (!origin) return false;
  if (EXTRA_ORIGINS.includes(origin)) return true;
  let host;
  try { host = new URL(origin).host; } catch { return false; }
  const hosts = [req.headers.host, req.headers['x-forwarded-host']].filter(Boolean).flatMap((h) => String(h).split(','));
  // A page served by the other service of this pair (studio ↔ engine) is ours too.
  const ours = [`${HOST}:${STUDIO_PORT}`, `${HOST}:${ENGINE_PORT}`, `localhost:${STUDIO_PORT}`, `localhost:${ENGINE_PORT}`];
  return hosts.some((h) => h.trim() === host) || ours.includes(host);
}
