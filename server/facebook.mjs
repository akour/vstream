import crypto from 'node:crypto';
import { readJson, writeJson } from './storage.mjs';

/**
 * Facebook Live chat → the chat hub, so every game works with Facebook viewers;
 * and the host bot can comment as your Page.
 *
 * Facebook only lets apps read live comments on a *Page* (not a personal
 * profile), with a Page access token. You make your own free Meta app (it can
 * stay in development mode: as its admin you can use it on your own Pages
 * without Facebook reviewing it), paste its App ID + App secret here, and
 * sign in once with Facebook. vStream keeps a Page token, which doesn't expire.
 *
 * Streaming to Facebook is separate: RTMPS with the Live Producer stream key
 * (settings.mjs, destination 'facebook'). Once you're live, this finds the
 * Page's live video and reads its comments every 2 s.
 *
 * Tokens and the app secret stay here (facebook.json, mode 600), never in the browser.
 */

const FILE = 'facebook.json'; // { appId, appSecret, userToken, pages: [{id, name, token}], pageId, on }
const GRAPH = 'https://graph.facebook.com/v24.0';
const DIALOG = 'https://www.facebook.com/v24.0/dialog/oauth';
const SCOPES = ['pages_show_list', 'pages_read_engagement', 'pages_read_user_content', 'pages_manage_engagement'];
const POLL_MS = 2_000;
const FIND_MS = 10_000; // looking for the live video
const CHECK_MS = 30_000; // is it still live? viewers?
const LIMIT_MS = 60_000; // Facebook said "too many calls"

export const validAppId = (v) => /^\d{5,20}$/.test(String(v ?? ''));
export const validAppSecret = (v) => /^[a-f0-9]{32}$/i.test(String(v ?? ''));
/** Where Facebook may send the browser back to: the studio's own address. */
export function validOrigin(o) {
  try {
    const u = new URL(String(o));
    if (u.pathname !== '/' || u.search || u.hash || u.username) return false;
    return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname));
  } catch { return false; }
}

/** One Facebook comment → a chat hub message. Names are hidden by Facebook when the token can't see them. */
export function toChatMessage(c, pageId) {
  const text = String(c?.message ?? '').trim();
  if (!text || !c?.id) return null;
  const from = c.from || null;
  const created = Number(c.created_time) * 1000;
  return {
    id: `fb-${c.id}`,
    author: from?.name || 'Facebook viewer',
    // No "from": every comment counts as its own viewer (Facebook hid who wrote it).
    authorId: from?.id ? `fb-${from.id}` : `fb-c-${c.id}`,
    role: from?.id && from.id === pageId ? 'host' : '',
    text,
    at: Number.isFinite(created) && Math.abs(created - Date.now()) < 120_000 ? created : Date.now(),
    source: 'facebook',
  };
}

export class GraphError extends Error {
  constructor(e, status) {
    super(e?.message || `Facebook error (HTTP ${status})`);
    this.code = e?.code;
    this.subcode = e?.error_subcode;
    this.status = status;
  }
  get tokenBad() { return this.code === 190 || this.code === 102; }
  get rateLimited() { return [4, 17, 32, 613, 80001].includes(this.code); }
}

export async function createFacebook({ chat, onChange, fetch: doFetch = fetch, now = Date.now }) {
  let cfg = await readJson(FILE, {});
  const pending = new Map(); // state -> { redirect, until }
  // state: off | finding (live video) | waiting (not live yet) | live | error
  const st = { state: 'off', error: '', messages: 0, viewers: null, videoId: '', hiddenNames: false };
  let want = false;
  let gen = 0;
  let timer = null;
  let target = null; // { live, object }: live video id, and the object whose comments we read / post to
  let lastCheck = 0;
  let needsReauth = false;
  const seen = new Set();

  const save = () => writeJson(FILE, cfg, 0o600);
  const set = (patch) => { Object.assign(st, patch); onChange?.(); };
  const page = () => (cfg.pages || []).find((p) => p.id === cfg.pageId) || null;
  const proof = (token) => crypto.createHmac('sha256', cfg.appSecret || '').update(token).digest('hex');

  async function graph(path, { token, method = 'GET', params = {} } = {}) {
    const q = new URLSearchParams({ ...params, ...(token ? { access_token: token, appsecret_proof: proof(token) } : {}) });
    const url = `${GRAPH}/${path.replace(/^\//, '')}`;
    const res = method === 'GET'
      ? await doFetch(`${url}?${q}`, { signal: AbortSignal.timeout(15_000) })
      : await doFetch(url, { method, body: q, signal: AbortSignal.timeout(15_000) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.error) throw new GraphError(json.error, res.status);
    return json;
  }

  function status() {
    const p = page();
    return {
      configured: Boolean(cfg.appId && cfg.appSecret),
      appId: cfg.appId || '',
      connected: Boolean(p?.token),
      needsReauth,
      pages: (cfg.pages || []).map(({ id, name }) => ({ id, name })),
      pageId: p?.id || '',
      pageName: p?.name || '',
      canPost: canPost(),
      chat: { ...st },
    };
  }

  // ---- Setup and sign-in ----
  async function setCredentials({ appId, appSecret }) {
    appId = String(appId ?? '').trim();
    appSecret = String(appSecret ?? '').trim();
    if (!validAppId(appId)) throw new Error('The App ID is a long number (Meta for Developers → your app → App settings → Basic).');
    if (!validAppSecret(appSecret)) throw new Error('The App secret is 32 letters and numbers (App settings → Basic → App secret → Show).');
    if (appId !== cfg.appId) { stopChat(); cfg = {}; } // tokens belong to the old app
    cfg = { ...cfg, appId, appSecret };
    await save();
    onChange?.();
  }

  function authUrl(origin) {
    if (!cfg.appId) throw new Error('Add your Meta app first (App ID and App secret).');
    if (!validOrigin(origin)) throw new Error('Open vStream over https (or on localhost) to sign in with Facebook.');
    const state = crypto.randomBytes(16).toString('hex');
    const redirect = `${new URL(origin).origin}/oauth/facebook/callback`;
    for (const [k, v] of pending) if (v.until < now()) pending.delete(k);
    pending.set(state, { redirect, until: now() + 15 * 60_000 });
    return `${DIALOG}?${new URLSearchParams({ client_id: cfg.appId, redirect_uri: redirect, state, scope: SCOPES.join(','), response_type: 'code' })}`;
  }

  async function finishAuth({ code, state, error, error_description: why }) {
    if (error) throw new Error(why || 'Facebook sign-in was cancelled.');
    const p = pending.get(String(state || ''));
    if (!p || p.until < now()) throw new Error('This sign-in link expired. Press Connect Facebook again.');
    pending.delete(state);
    const base = { client_id: cfg.appId, client_secret: cfg.appSecret };
    const short = await graph('oauth/access_token', { params: { ...base, redirect_uri: p.redirect, code: String(code || '') } });
    const long = await graph('oauth/access_token', { params: { ...base, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token } });
    // Page tokens made from a long-lived user token don't expire.
    const res = await graph('me/accounts', { token: long.access_token, params: { fields: 'id,name,access_token', limit: '100' } });
    const pages = (res.data || []).filter((x) => x.access_token).map((x) => ({ id: String(x.id), name: String(x.name || 'Page'), token: x.access_token }));
    if (!pages.length) throw new Error('No Facebook Page came back. Facebook can only share chat from a Page you manage: make one (or pick it when Facebook asks which Pages to share), then connect again.');
    cfg = { ...cfg, userToken: long.access_token, pages, pageId: pages.some((x) => x.id === cfg.pageId) ? cfg.pageId : pages[0].id };
    needsReauth = false;
    await save();
    onChange?.();
    if (want) restart();
  }

  async function setPage(id) {
    if (!(cfg.pages || []).some((p) => p.id === String(id))) throw new Error('Pick one of your Pages.');
    cfg.pageId = String(id);
    await save();
    if (want) restart(); else onChange?.();
  }

  async function disconnect() {
    stopChat();
    if (cfg.userToken) graph('me/permissions', { token: cfg.userToken, method: 'DELETE' }).catch(() => {});
    cfg = { appId: cfg.appId, appSecret: cfg.appSecret };
    needsReauth = false;
    await save();
    onChange?.();
  }

  // ---- Reading the chat ----
  function schedule(ms, my) {
    clearTimeout(timer);
    timer = setTimeout(() => my === gen && want && step(my), ms);
    timer.unref?.();
  }

  async function findLive(p) {
    const res = await graph(`${p.id}/live_videos`, { token: p.token, params: { fields: 'id,status,live_views,video{id}', limit: '10' } });
    const v = (res.data || []).find((x) => x.status === 'LIVE');
    return v ? { live: String(v.id), object: String(v.video?.id || v.id), viewers: v.live_views ?? null } : null;
  }

  async function step(my) {
    const p = page();
    if (!p) { want = false; return set({ state: 'error', error: 'Connect Facebook first.' }); }
    try {
      if (!target) {
        const t = await findLive(p);
        if (my !== gen) return;
        if (!t) {
          set({ state: 'waiting', error: `${p.name} isn't live yet. Chat connects as soon as the live video starts on the Page.` });
          return schedule(FIND_MS, my);
        }
        target = t;
        lastCheck = now();
        await readComments(p, my, true);
        if (my !== gen) return;
        set({ state: 'live', error: '', videoId: t.live, viewers: t.viewers });
        return schedule(POLL_MS, my);
      }
      if (now() - lastCheck > CHECK_MS) {
        lastCheck = now();
        const v = await graph(target.live, { token: p.token, params: { fields: 'status,live_views' } });
        if (my !== gen) return;
        if (v.status !== 'LIVE') {
          target = null;
          set({ state: 'waiting', error: 'Your Facebook live video ended.', viewers: null });
          return schedule(FIND_MS, my);
        }
        if (v.live_views !== st.viewers) set({ viewers: v.live_views ?? null });
      }
      await readComments(p, my, false);
      if (my !== gen) return;
      if (st.state !== 'live' || st.error) set({ state: 'live', error: '' });
      schedule(POLL_MS, my);
    } catch (e) {
      if (my !== gen) return;
      console.error('[facebook]', e.message);
      if (e.tokenBad) {
        want = false;
        needsReauth = true;
        void saveOn();
        return set({ state: 'error', error: 'Facebook signed vStream out. Press Connect Facebook again.' });
      }
      if (e.code === 10 || e.code === 200) {
        want = false;
        void saveOn();
        return set({ state: 'error', error: `Facebook refused: ${e.message} Connect again and allow every permission it asks for.` });
      }
      set({ state: target ? 'live' : 'waiting', error: e.rateLimited ? 'Facebook asked vStream to slow down. Trying again in a minute.' : `Facebook chat problem: ${e.message}`.slice(0, 200) });
      schedule(e.rateLimited ? LIMIT_MS : FIND_MS, my);
    }
  }

  async function readComments(p, my, first) {
    const res = await graph(`${target.object}/comments`, {
      token: p.token,
      params: { fields: 'id,message,created_time,from{id,name}', order: 'reverse_chronological', filter: 'stream', live_filter: 'no_filter', date_format: 'U', limit: '50' },
    });
    if (my !== gen) return;
    for (const c of (res.data || []).slice().reverse()) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      if (seen.size > 5000) seen.delete(seen.values().next().value);
      const m = toChatMessage(c, p.id);
      if (!m) continue;
      const created = Number(c.created_time) * 1000;
      if (first && Number.isFinite(created) && now() - created > 30_000) continue; // comments from before vStream started reading
      if (!c.from && !st.hiddenNames) set({ hiddenNames: true });
      st.messages++;
      chat.publish(m);
    }
  }

  const saveOn = () => { cfg.on = want; return save().catch((e) => console.error('[facebook] save', e.message)); };
  function close() { gen++; clearTimeout(timer); target = null; }
  function restart() { close(); set({ state: 'finding', error: '', viewers: null, videoId: '' }); step(gen); }

  function startChat() {
    if (!page()?.token) throw new Error('Connect Facebook first.');
    if (want && ['live', 'finding'].includes(st.state)) return;
    want = true;
    void saveOn();
    Object.assign(st, { messages: 0, hiddenNames: false });
    restart();
  }
  function stopChat() {
    const was = want;
    want = false;
    close();
    if (was) void saveOn();
    set({ state: 'off', error: '', viewers: null, videoId: '' });
  }

  // ---- The host bot's comments, as the Page ----
  function canPost() { return Boolean(want && target && st.state === 'live' && page()?.token); }
  async function sendChat(text) {
    const p = page();
    if (!canPost()) throw new Error('No Facebook live video to comment on.');
    await graph(`${target.object}/comments`, { token: p.token, method: 'POST', params: { message: String(text).slice(0, 500) } });
  }

  const api = { status, setCredentials, authUrl, finishAuth, setPage, disconnect, startChat, stopChat, canPost, sendChat, wanted: () => want, name: 'facebook' };
  if (cfg.on && page()?.token) { want = false; startChat(); } // the studio restarted while chat was on
  return api;
}
