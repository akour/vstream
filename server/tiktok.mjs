import { readJson, writeJson } from './storage.mjs';

/**
 * TikTok LIVE chat → the chat hub, so every game works with TikTok viewers.
 *
 * TikTok has no public chat API. This reads the chat the way tiktok.com's LIVE
 * page does, through the tiktok-live-connector package (unofficial). Only the
 * creator's @username is needed: no sign-in. The package asks the Euler Stream
 * sign server (eulerstream.com) to sign the connection, so that service sees
 * which @username is being read.
 *
 * Streaming to TikTok is separate: it is plain RTMP (settings.mjs, destination
 * 'tiktok') with the server URL + stream key from TikTok LIVE Studio.
 */

const FILE = 'tiktok.json'; // { user, on } — on: keep reading chat after a studio restart
const RETRY_MS = [5_000, 10_000, 20_000, 30_000]; // then every 30 s
const CONNECT_TIMEOUT_MS = 30_000;
const OFFLINE_RETRY_MS = 15_000; // the LIVE may need a moment to appear after the feed starts

export const normalizeUser = (u) => String(u ?? '').trim().replace(/^https?:\/\/(www\.)?tiktok\.com\//i, '').replace(/^@/, '').replace(/\/.*$/, '');
export const validUser = (u) => typeof u === 'string' && /^[A-Za-z0-9._]{2,24}$/.test(u);

/** One TikTok chat comment → a chat hub message. */
export function toChatMessage(data) {
  const u = data?.user || {};
  const text = String(data?.comment ?? '').trim();
  if (!text) return null;
  const who = data?.userIdentity || {};
  const role = who.isAnchor ? 'host' : who.isModeratorOfAnchor ? 'mod' : who.isSubscriberOfAnchor ? 'member' : '';
  const urls = (u.profilePicture?.url || []).filter((x) => /^https:\/\//.test(x));
  const photo = urls.find((x) => /jpe?g/i.test(x)) || urls.find((x) => !/heic/i.test(x)) || '';
  const created = Number(data?.common?.createTime);
  const name = u.nickname || u.uniqueId || 'Viewer';
  return {
    id: data?.common?.msgId ? `tt-${data.common.msgId}` : '',
    author: name,
    authorId: `tt-${u.userId || u.uniqueId || name}`,
    photo,
    role,
    text,
    // createTime is ms on TikTok's side; trust it only when it is close to now (clock or unit surprises)
    at: Number.isFinite(created) && Math.abs(created - Date.now()) < 120_000 ? created : Date.now(),
    source: 'tiktok',
  };
}

export async function createTiktok({ chat, onChange, connect: makeConnection }) {
  const cfg = await readJson(FILE, {});
  let user = validUser(cfg.user) ? cfg.user : '';
  // state: off | connecting | waiting (not live yet) | live | reconnecting | error
  const st = { state: 'off', error: '', messages: 0, viewers: null, roomId: '' };
  let want = false;
  let conn = null;
  let timer = null;
  let tries = 0;
  let gen = 0; // bumps on stop/start so late events from an old connection are ignored

  const save = () => writeJson(FILE, { user, on: want }, 0o600).catch((e) => console.error('[tiktok] save', e.message));
  const set = (patch) => { Object.assign(st, patch); onChange?.(); };

  async function defaultConnect(username) {
    const { TikTokLiveConnection } = await import('tiktok-live-connector');
    return new TikTokLiveConnection(username, { processInitialData: false, fetchRoomInfoOnConnect: true, enableExtendedGiftInfo: false });
  }

  function schedule(ms, my) {
    clearTimeout(timer);
    timer = setTimeout(() => my === gen && want && open(my), ms);
    timer.unref?.();
  }

  async function open(my) {
    if (!want || my !== gen) return;
    set({ state: tries ? 'reconnecting' : 'connecting', error: '' });
    let c;
    try {
      c = await (makeConnection || defaultConnect)(user);
      if (my !== gen) return;
      conn = c;
      c.on('chat', (data) => {
        if (my !== gen) return;
        const m = toChatMessage(data);
        if (!m) return;
        st.messages++;
        chat.publish(m);
      });
      c.on('roomUser', (d) => {
        if (my !== gen || !Number.isFinite(d?.viewerCount)) return;
        if (d.viewerCount !== st.viewers) set({ viewers: d.viewerCount });
      });
      c.on('streamEnd', () => {
        if (my !== gen) return;
        set({ state: 'waiting', error: 'Your TikTok LIVE ended.' });
        schedule(OFFLINE_RETRY_MS, my);
      });
      c.on('disconnected', () => {
        if (my !== gen || !want || st.state === 'waiting') return;
        const ms = RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)];
        set({ state: 'reconnecting', error: 'Lost the TikTok chat connection.' });
        schedule(ms, my);
      });
      c.on('error', (e) => console.error('[tiktok]', e?.message || e));
      let to;
      const state = await Promise.race([c.connect(), new Promise((_, rej) => { to = setTimeout(() => rej(new Error('TikTok did not answer in 30 s.')), CONNECT_TIMEOUT_MS); })]).finally(() => clearTimeout(to));
      if (my !== gen) { c.disconnect?.().catch?.(() => {}); return; }
      tries = 0;
      set({ state: 'live', error: '', roomId: String(state?.roomId || '') });
    } catch (e) {
      if (my !== gen) return;
      c?.disconnect?.()?.catch?.(() => {});
      conn = null;
      const name = e?.constructor?.name || '';
      if (name === 'UserOfflineError' || /offline|not.*live/i.test(e?.message || '')) {
        set({ state: 'waiting', error: `@${user} isn't live on TikTok yet. Chat connects as soon as the LIVE starts.` });
        return schedule(OFFLINE_RETRY_MS, my);
      }
      if (name === 'InvalidUniqueIdError') {
        want = false;
        void save();
        return set({ state: 'error', error: `There's no TikTok account @${user}.` });
      }
      const ms = RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)];
      const msg = name === 'SignatureRateLimitError' ? 'TikTok chat is busy (sign server rate limit). Trying again shortly.' : `TikTok chat problem: ${e?.message || e}`.slice(0, 200);
      set({ state: 'reconnecting', error: msg });
      schedule(ms, my);
    }
  }

  function close() {
    gen++;
    clearTimeout(timer);
    const c = conn;
    conn = null;
    if (c) Promise.resolve().then(() => c.disconnect()).catch(() => {});
  }

  const api = {
    status: () => ({ user, chat: { ...st } }),
    async setUser(raw) {
      const u = normalizeUser(raw);
      if (u && !validUser(u)) throw new Error('That does not look like a TikTok username.');
      if (u === user) return;
      user = u;
      await save();
      if (want) { close(); user ? (tries = 0, open(gen)) : (want = false, set({ state: 'off', error: '' })); }
      else onChange?.();
    },
    /** Starts reading the chat; keeps trying (and waits for the LIVE to start) until stopChat(). */
    startChat() {
      if (!user) throw new Error('Add your TikTok username first.');
      if (want && ['live', 'connecting'].includes(st.state)) return;
      close();
      want = true;
      void save();
      tries = 0;
      Object.assign(st, { messages: 0, viewers: null, roomId: '' });
      open(gen);
    },
    stopChat() {
      want = false;
      void save();
      close();
      set({ state: 'off', error: '', viewers: null });
    },
    wanted: () => want,
  };
  if (cfg.on && user) api.startChat(); // the studio restarted while chat was on
  return api;
}
