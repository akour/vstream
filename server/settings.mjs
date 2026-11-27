import { readJson, writeJson } from './storage.mjs';

const FILE = 'settings.json';
const DEFAULTS = {
  destination: 'file', // 'file' = local test recording, 'youtube' = signed-in YouTube, 'tiktok' = TikTok server + key, 'facebook' = Facebook Live key, 'rtmp' = custom server + key
  youtubeTitle: 'vStream live',
  youtubePrivacy: 'public',
  rtmpUrl: 'rtmp://a.rtmp.youtube.com/live2',
  streamKey: '',
  // TikTok LIVE Studio gives a server URL + stream key (often new for every LIVE).
  tiktokUrl: '',
  tiktokKey: '',
  // Facebook Live Producer → "Streaming software": the server is always the same; the key can be kept (persistent key).
  facebookUrl: 'rtmps://live-api-s.facebook.com:443/rtmp',
  facebookKey: '',
  encoder: 'h264_vaapi', // libx264 | h264_nvenc | h264_vaapi (GPU; keeps 1080x1920 real-time on laptops)
  videoBitrateKbps: 6000,
  // Height the browser encodes at (width = 9/16 of it). Chrome on Linux has only a
  // software H.264 encoder: 1280 keeps 30 fps with headroom; 1920 needs a strong CPU.
  quality: 1280,
  // 'server': the vStream engine on this machine makes the stream; the studio window is a remote control.
  // 'window': the studio window makes the stream itself (the older way).
  engine: 'server',
};
const ENCODERS = ['libx264', 'h264_nvenc', 'h264_vaapi'];

export async function loadSettings() {
  return { ...DEFAULTS, ...(await readJson(FILE, {})) };
}

/** What the browser may see: never the stream key itself. */
export function publicSettings(s) {
  const { streamKey, tiktokKey, facebookKey, ...rest } = s;
  return { ...rest, hasStreamKey: Boolean(streamKey), hasTiktokKey: Boolean(tiktokKey), hasFacebookKey: Boolean(facebookKey) };
}

/** RTMP address + key for 'tiktok' / 'facebook' / 'rtmp'. Server-side only. */
export function rtmpTarget(s, destination) {
  if (destination === 'facebook') {
    if (!s.facebookUrl || !s.facebookKey) throw new Error('Paste your Facebook stream key (Live Producer → Streaming software) in Go live first.');
    return { target: `${s.facebookUrl}/${s.facebookKey}`, redact: s.facebookKey };
  }
  if (destination === 'tiktok') {
    if (!s.tiktokUrl || !s.tiktokKey) throw new Error('Paste the TikTok server URL and stream key (from TikTok LIVE Studio) in Go live first.');
    return { target: `${s.tiktokUrl}/${s.tiktokKey}`, redact: s.tiktokKey };
  }
  if (!s.streamKey) throw new Error('Add your stream key in Stream settings first.');
  return { target: `${s.rtmpUrl}/${s.streamKey}`, redact: s.streamKey };
}

export async function updateSettings(patch) {
  const current = await loadSettings();
  const next = { ...current };
  if (patch.destination !== undefined) {
    if (!['file', 'youtube', 'tiktok', 'facebook', 'rtmp'].includes(patch.destination)) throw new Error('Unknown destination.');
    next.destination = patch.destination;
  }
  if (patch.rtmpUrl !== undefined) {
    const url = String(patch.rtmpUrl).trim().replace(/\/+$/, '');
    if (!/^rtmps?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(url)) throw new Error('Server URL must start with rtmp:// or rtmps://');
    next.rtmpUrl = url;
  }
  if (typeof patch.streamKey === 'string' && patch.streamKey.trim()) {
    const key = patch.streamKey.trim();
    if (/\s/.test(key) || key.length > 300) throw new Error('That stream key does not look right.');
    next.streamKey = key;
  }
  if (patch.clearStreamKey) next.streamKey = '';
  if (patch.tiktokUrl !== undefined) {
    const url = String(patch.tiktokUrl).trim().replace(/\/+$/, '');
    if (url && !/^rtmps?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(url)) throw new Error('TikTok server URL must start with rtmp:// or rtmps://');
    next.tiktokUrl = url;
  }
  if (typeof patch.tiktokKey === 'string' && patch.tiktokKey.trim()) {
    const key = patch.tiktokKey.trim();
    if (/\s/.test(key) || key.length > 300) throw new Error('That TikTok stream key does not look right.');
    next.tiktokKey = key;
  }
  if (patch.facebookUrl !== undefined) {
    const url = String(patch.facebookUrl).trim().replace(/\/+$/, '') || DEFAULTS.facebookUrl;
    if (!/^rtmps?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(url)) throw new Error('Facebook server URL must start with rtmps:// or rtmp://');
    next.facebookUrl = url;
  }
  if (typeof patch.facebookKey === 'string' && patch.facebookKey.trim()) {
    const key = patch.facebookKey.trim();
    if (/\s/.test(key) || key.length > 300) throw new Error('That Facebook stream key does not look right.');
    next.facebookKey = key;
  }
  if (patch.youtubeTitle !== undefined) {
    const t = String(patch.youtubeTitle).trim();
    if (!t || t.length > 100) throw new Error('Title must be 1–100 characters.');
    next.youtubeTitle = t;
  }
  if (patch.youtubePrivacy !== undefined) {
    if (!['public', 'unlisted', 'private'].includes(patch.youtubePrivacy)) throw new Error('Unknown privacy setting.');
    next.youtubePrivacy = patch.youtubePrivacy;
  }
  if (patch.encoder !== undefined) {
    if (!ENCODERS.includes(patch.encoder)) throw new Error('Unknown encoder.');
    next.encoder = patch.encoder;
  }
  if (patch.quality !== undefined) {
    if (![1280, 1920].includes(+patch.quality)) throw new Error('Quality must be 720p or 1080p.');
    next.quality = +patch.quality;
  }
  if (patch.videoBitrateKbps !== undefined) {
    const v = Number(patch.videoBitrateKbps);
    if (!Number.isFinite(v) || v < 1000 || v > 20000) throw new Error('Video bitrate must be 1000–20000 kbps.');
    next.videoBitrateKbps = Math.round(v);
  }
  if (patch.engine !== undefined) {
    if (!['server', 'window'].includes(patch.engine)) throw new Error('Unknown engine setting.');
    next.engine = patch.engine;
  }
  await writeJson(FILE, next, 0o600);
  return next;
}
