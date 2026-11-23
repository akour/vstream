import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './storage.mjs';

/**
 * Media sources (like OBS's Media Source, and how Deck Studio played video):
 * the URL is resolved with yt-dlp to the actual stream, and FFmpeg repackages
 * it — without re-encoding — into a short live HLS playlist served from this
 * origin. The studio plays that with hls.js, so the browser decodes the video
 * in hardware and draws it straight onto the canvas at full frame rate.
 *
 * (Twitch & co. refuse playback requests from other websites' origins, so the
 * studio can't fetch their streams directly; the backend can.)
 */

export const MEDIA_DIR = path.join(DATA_DIR, 'media');
const IDLE_STOP_MS = 30_000; // no studio heartbeat for this long → stop
const YTDLP = process.env.VSTREAM_YTDLP || 'yt-dlp';
// Prefer H.264 + AAC so FFmpeg can copy them into HLS without re-encoding, at about 720p
// (1280 on the long side): on the 1080-wide vertical canvas a 16:9 video is only 608 px
// tall, so 1080p or 60 fps sources just cost decoding work in the engine.
// Order: ~720p at 30 fps, then ~720p at any frame rate, then whatever is best up to 1080p.
const UPTO_720 = '[height<=1280][width<=1280]';
const NEAR_720 = [`${UPTO_720}[height>=600]`, `${UPTO_720}[width>=600][height>=1000]`]; // landscape, vertical
const FORMAT = [
  ...NEAR_720.flatMap((r) => [`bv*[vcodec^=avc1]${r}[fps<=30]+ba[acodec^=mp4a]`, `b[vcodec^=avc1]${r}[fps<=30]`]),
  `bv*[vcodec^=avc1]${UPTO_720}+ba[acodec^=mp4a]`, `b[vcodec^=avc1]${UPTO_720}`,
  'bv*[vcodec^=avc1][height<=1080]+ba[acodec^=mp4a]', 'b[vcodec^=avc1][height<=1080]', 'bv*[height<=1080]+ba', 'b[height<=1080]', 'b',
].join('/');

function resolve(url) {
  return new Promise((ok, fail) => {
    const p = spawn(YTDLP, ['-q', '--no-warnings', '--no-playlist', '-f', FORMAT, '--print', 'title', '--print', 'is_live', '--print', 'urls', url], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    const timer = setTimeout(() => p.kill('SIGKILL'), 45_000);
    p.on('error', () => fail(new Error('yt-dlp is not installed.')));
    p.on('close', (code) => {
      clearTimeout(timer);
      const lines = out.trim().split('\n').filter(Boolean);
      // --print lines come first, then -g URLs (1 combined, or video + audio).
      const urls = lines.filter((l) => /^https?:\/\//.test(l));
      const meta = lines.filter((l) => !/^https?:\/\//.test(l));
      if (code !== 0 || !urls.length) return fail(new Error((err.split('\n').find((l) => l.startsWith('ERROR')) || 'Could not open this link.').replace(/^ERROR:\s*/, '').slice(0, 200)));
      ok({ urls: urls.slice(0, 2), title: meta[0] || '', live: meta[1] === 'True' });
    });
  });
}

export function createMediaHost() {
  const sessions = new Map(); // layerId -> session

  function status(s) {
    return { state: s.state, error: s.error, title: s.title, live: s.live, playlist: s.state === 'running' ? `/media/${s.id}/index.m3u8` : '' };
  }

  async function start(s) {
    s.state = 'resolving';
    s.error = '';
    let r;
    try {
      r = await resolve(s.url);
    } catch (e) {
      return retry(s, e.message);
    }
    if (s.stopped) return;
    Object.assign(s, { title: r.title, live: r.live });
    await fs.rm(s.dir, { recursive: true, force: true });
    await fs.mkdir(s.dir, { recursive: true });
    const inputs = r.urls.flatMap((u) => ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5', '-i', u]);
    const maps = r.urls.length > 1 ? ['-map', '0:v:0', '-map', '1:a:0'] : ['-map', '0:v:0', '-map', '0:a:0?'];
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      ...(r.live ? [] : ['-re']), // VOD: read at playback speed; live sources pace themselves
      ...inputs, ...maps,
      '-c', 'copy',
      '-f', 'hls', '-hls_time', '1', '-hls_list_size', '8',
      // epoch numbering keeps sequence numbers increasing across restarts
      '-hls_flags', 'delete_segments+independent_segments+omit_endlist+discont_start',
      '-hls_start_number_source', 'epoch',
      path.join(s.dir, 'index.m3u8'),
    ];
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    s.proc = proc;
    let err = '';
    proc.stderr.on('data', (d) => (err = (err + d).slice(-500)));
    // Ready once the first playlist exists.
    const ready = setInterval(async () => {
      if (s.proc !== proc) return clearInterval(ready);
      if (await fs.access(path.join(s.dir, 'index.m3u8')).then(() => true, () => false)) {
        clearInterval(ready);
        s.state = 'running';
        s.restarts = 0;
      }
    }, 300);
    proc.on('exit', (code) => {
      clearInterval(ready);
      if (s.proc !== proc || s.stopped) return;
      s.proc = null;
      if (!s.live && code === 0) {
        s.state = 'ended'; // a video file/VOD finished
        return;
      }
      // Live stream dropped or its resolved URL expired: resolve again.
      retry(s, err.trim().split('\n').pop() || `FFmpeg exited (${code}).`);
    });
  }

  function retry(s, message) {
    if (s.stopped) return;
    s.state = 'error';
    s.error = message;
    s.restarts = (s.restarts || 0) + 1;
    clearTimeout(s.retryTimer);
    s.retryTimer = setTimeout(() => start(s), Math.min(30_000, 2000 * s.restarts));
  }

  function stop(s) {
    s.stopped = true;
    clearTimeout(s.retryTimer);
    clearTimeout(s.idleTimer);
    s.proc?.kill('SIGTERM');
    sessions.delete(s.id);
    fs.rm(s.dir, { recursive: true, force: true }).catch(() => {});
  }

  /** Studio heartbeat: keep (or start) the session for this layer and URL. */
  function ensure(id, url) {
    if (!/^[\w-]{1,64}$/.test(id)) throw new Error('Bad layer id.');
    url = String(url || '').trim();
    if (!/^https?:\/\//i.test(url)) throw new Error('Paste an http(s) link (Twitch, YouTube, Kick, .m3u8, .mp4 …).');
    let s = sessions.get(id);
    if (s && s.url !== url) {
      stop(s);
      s = null;
    }
    if (!s) {
      s = { id, url, dir: path.join(MEDIA_DIR, id), state: 'resolving', error: '', title: '', live: false, proc: null, stopped: false };
      sessions.set(id, s);
      start(s);
    }
    clearTimeout(s.idleTimer);
    s.idleTimer = setTimeout(() => stop(s), IDLE_STOP_MS);
    return status(s);
  }

  function restart(id) {
    const s = sessions.get(id);
    if (!s) return;
    s.proc?.kill('SIGTERM');
    s.proc = null;
    clearTimeout(s.retryTimer);
    start(s);
  }

  function release(id) {
    const s = sessions.get(id);
    if (s) stop(s);
  }

  async function shutdown() {
    for (const s of [...sessions.values()]) stop(s);
  }

  return { ensure, restart, release, shutdown };
}
