import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readJson, writeJson } from './storage.mjs';
import { openChatStream } from './youtube-chat-stream.mjs';
import { fetchLiveMetadata, openWebChat, WebChatFormatError } from './youtube-chat-web.mjs';

/**
 * YouTube: one sign-in for both streaming and chat.
 *
 * Sign-in: Google OAuth for a *Desktop app* client with a loopback redirect
 * (http://127.0.0.1:<port>/oauth/youtube/callback) and PKCE.
 * Streaming (same order as Deck Studio): a reusable "vStream" stream input
 * provides the RTMP address + key (never sent to the browser). Once FFmpeg's
 * feed is active, a broadcast is created, bound to that input and moved live.
 * Chat: attaches to that broadcast automatically. It is read like the
 * youtube.com chat window does (youtube-chat-web.mjs), which uses no API quota,
 * so the daily allowance is left for going live. If that reader stops working,
 * it falls back to the official StreamList reader (Deck Studio's), and back again
 * if the API quota runs out.
 */

const FILE = 'youtube.json'; // client id/secret + refresh token; written 0600
const SCOPE = 'https://www.googleapis.com/auth/youtube.force-ssl'; // manage broadcasts + read chat
const DECK_CONFIG = path.join(os.homedir(), '.local/share/deck-studio-local/config.json');

export async function createYoutube({ chat, baseUrl, onChange }) {
  let cfg = await readJson(FILE, {});
  let access = { token: '', expiresAt: 0 };
  let pendingAuth = null; // { state, verifier, at }
  const broadcast = { phase: 'idle', id: '', title: '', error: '', watchUrl: '', job: 0 };
  const live = { state: 'off', error: '', title: '', videoId: '', chatId: '', messages: 0, close: null, pageToken: '', retry: null, backoff: 3000, via: 'web', webFails: 0, since: 0 };

  const save = () => writeJson(FILE, cfg, 0o600);
  const isQuota = (e) => /quota|exhausted/i.test(e?.message || '');
  const redirectUri = () => `${baseUrl}/oauth/youtube/callback`;
  const emit = () => onChange?.();

  function status() {
    return {
      configured: Boolean(cfg.clientId && cfg.clientSecret),
      connected: Boolean(cfg.refreshToken),
      // Signed in before streaming was added (read-only access): sign in again once.
      needsReauth: Boolean(cfg.refreshToken) && cfg.scope !== SCOPE,
      broadcast: { phase: broadcast.phase, id: broadcast.id, title: broadcast.title, error: broadcast.error, watchUrl: broadcast.watchUrl },
      channelTitle: cfg.channelTitle || '',
      deckCredentialsAvailable: !cfg.clientId && deckAvailable,
      chat: { state: live.state, error: live.error, title: live.title, videoId: live.videoId, messages: live.messages, via: live.via },
    };
  }

  let deckAvailable = false;
  fs.access(DECK_CONFIG).then(() => { deckAvailable = true; emit(); }, () => {});

  // ---- credentials ----
  async function setCredentials({ clientId, clientSecret, credentialDocument }) {
    if (credentialDocument) {
      let doc;
      try { doc = typeof credentialDocument === 'string' ? JSON.parse(credentialDocument) : credentialDocument; }
      catch { throw new Error('That file is not valid JSON. Use the credentials JSON downloaded from Google Cloud.'); }
      if (!doc.installed) throw new Error('Use credentials for a "Desktop app" OAuth client.');
      clientId = doc.installed.client_id;
      clientSecret = doc.installed.client_secret;
    }
    clientId = String(clientId || '').trim();
    clientSecret = String(clientSecret || '').trim();
    if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error('Enter a valid Google OAuth client ID.');
    if (!clientSecret || /\s/.test(clientSecret)) throw new Error('Enter the matching client secret.');
    if (cfg.refreshToken && clientId !== cfg.clientId) throw new Error('Disconnect YouTube before changing credentials.');
    cfg = { ...cfg, clientId, clientSecret };
    await save();
    emit();
  }

  async function importFromDeck() {
    const deck = JSON.parse(await fs.readFile(DECK_CONFIG, 'utf8'));
    if (!deck.youtubeClientId || !deck.youtubeClientSecret) throw new Error('Deck Studio has no Google credentials saved.');
    await setCredentials({ clientId: deck.youtubeClientId, clientSecret: deck.youtubeClientSecret });
  }

  // ---- OAuth ----
  function authUrl() {
    if (!cfg.clientId) throw new Error('Add Google OAuth credentials first.');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const state = crypto.randomBytes(16).toString('hex');
    pendingAuth = { state, verifier, at: Date.now() };
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: redirectUri(),
      response_type: 'code',
      scope: SCOPE,
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
  }

  async function finishAuth({ code, state, error }) {
    if (error) throw new Error(`Google sign-in was cancelled (${error}).`);
    if (!pendingAuth || state !== pendingAuth.state || Date.now() - pendingAuth.at > 10 * 60_000) throw new Error('This sign-in link expired. Start again from vStream.');
    const { verifier } = pendingAuth;
    pendingAuth = null;
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri() }),
      signal: AbortSignal.timeout(15_000),
    });
    const tok = await res.json();
    if (!res.ok || !tok.refresh_token) throw new Error(tok.error_description || tok.error || 'Google did not return a refresh token.');
    access = { token: tok.access_token, expiresAt: Date.now() + (tok.expires_in - 60) * 1000 };
    cfg = { ...cfg, refreshToken: tok.refresh_token, scope: SCOPE };
    const me = await api('channels?part=snippet&mine=true');
    cfg.channelTitle = me.items?.[0]?.snippet?.title || '';
    cfg.channelId = me.items?.[0]?.id || '';
    await save();
    emit();
  }

  /**
   * Finish a sign-in from the address Google sent the browser to. Needed when the
   * studio runs on another machine (the Deck): Google returns to 127.0.0.1, which on
   * the laptop or phone is nothing, so the user pastes that address into vStream.
   */
  async function finishFromAddress(address) {
    let u;
    try { u = new URL(String(address || '').trim()); } catch { throw new Error("That isn't a web address. Copy the whole address from the page Google opened."); }
    if (!u.pathname.endsWith('/oauth/youtube/callback')) throw new Error('That address is not from the Google sign-in. Copy the address of the page that opened after you allowed access (it starts with http://127.0.0.1).');
    const q = Object.fromEntries(u.searchParams);
    if (!q.code && !q.error) throw new Error('That address has no sign-in code in it. Copy the whole address, including everything after the "?".');
    await finishAuth(q);
  }

  async function token() {
    if (access.token && Date.now() < access.expiresAt) return access.token;
    if (!cfg.refreshToken) throw new Error('Connect YouTube first.');
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: 'refresh_token' }),
      signal: AbortSignal.timeout(15_000),
    });
    const tok = await res.json();
    if (!res.ok) {
      if (tok.error === 'invalid_grant') { // revoked or expired: needs a new sign-in
        cfg = { ...cfg, refreshToken: '' };
        await save();
        emit();
      }
      throw new Error(tok.error_description || tok.error || 'Could not refresh YouTube access.');
    }
    access = { token: tok.access_token, expiresAt: Date.now() + (tok.expires_in - 60) * 1000 };
    return access.token;
  }

  async function api(pathname, { method = 'GET', body } = {}) {
    const res = await fetch(`https://www.googleapis.com/youtube/v3/${pathname}`, {
      method,
      headers: { authorization: `Bearer ${await token()}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const reason = data.error?.errors?.[0]?.reason || '';
      console.error(`[YouTube] ${method} ${pathname.split('?')[0]} → ${res.status} ${reason}: ${data.error?.message || ''}`);
      throw new Error(`${data.error?.message || `YouTube API error ${res.status}`} (${method} ${pathname.split('?')[0]})`);
    }
    return data;
  }

  async function disconnect() {
    stopChat();
    if (cfg.refreshToken) {
      fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(cfg.refreshToken)}`, { method: 'POST' }).catch(() => {});
    }
    cfg = { clientId: cfg.clientId, clientSecret: cfg.clientSecret }; // stream input id is per channel: drop it too
    access = { token: '', expiresAt: 0 };
    await save();
    emit();
  }

  // ---- live chat ----
  function videoIdFrom(input) {
    const s = String(input || '').trim();
    if (!s) return '';
    if (/^[\w-]{11}$/.test(s)) return s;
    try {
      const u = new URL(s);
      if (u.hostname === 'youtu.be') return u.pathname.slice(1, 12);
      const v = u.searchParams.get('v');
      if (v) return v;
      const m = /\/(?:live|shorts|embed)\/([\w-]{11})/.exec(u.pathname);
      if (m) return m[1];
    } catch { /* not a URL */ }
    throw new Error('Paste a YouTube video/live URL or an 11-character video ID.');
  }

  /** Finds the chat of the given video, or of your channel's current live broadcast. */
  async function findChat(videoInput) {
    const videoId = videoIdFrom(videoInput);
    if (videoId) {
      let d;
      try {
        d = await api(`videos?part=snippet,liveStreamingDetails&id=${videoId}`);
      } catch (e) {
        if (isQuota(e)) return { chatId: '', title: '', videoId }; // the web reader needs only the video
        throw e;
      }
      const v = d.items?.[0];
      if (!v) throw new Error('Video not found.');
      if (!v.liveStreamingDetails?.activeLiveChatId) throw new Error('That video has no active live chat.');
      return { chatId: v.liveStreamingDetails.activeLiveChatId, title: v.snippet.title, videoId };
    }
    const d = await api('liveBroadcasts?part=snippet,status&broadcastStatus=active&broadcastType=all&maxResults=5');
    const b = d.items?.find((x) => x.snippet?.liveChatId);
    if (!b) throw new Error('No live broadcast found on your channel. Go live first, or paste the live video URL.');
    return { chatId: b.snippet.liveChatId, title: b.snippet.title, videoId: b.id };
  }

  function stopChat() {
    forgetChat();
    clearTimeout(live.retry);
    live.close?.();
    Object.assign(live, { state: 'off', error: '', close: null, chatId: '', pageToken: '', title: '', videoId: '', backoff: 3000, via: 'web', webFails: 0, since: 0 });
    emit();
  }

  async function startChat(videoInput) {
    stopChat();
    live.state = 'connecting';
    emit();
    try {
      Object.assign(live, await findChat(videoInput));
    } catch (e) {
      Object.assign(live, { state: 'error', error: e.message });
      emit();
      throw e;
    }
    rememberChat();
    openStream();
  }

  /** Remember the attached chat, so it reconnects by itself after an app restart. */
  function rememberChat() {
    cfg = { ...cfg, activeChat: { chatId: live.chatId, videoId: live.videoId, title: live.title } };
    save().catch(() => {});
  }
  function forgetChat() {
    if (!cfg.activeChat) return;
    const { activeChat: _drop, ...rest } = cfg;
    cfg = rest;
    save().catch(() => {});
  }

  /** On startup: reattach the remembered chat if that broadcast is still live. */
  async function resumeChat() {
    const a = cfg.activeChat;
    if (!a?.videoId || !cfg.refreshToken) return;
    // No API call: the web reader says "ended" (and the chat is forgotten) if it's over.
    Object.assign(live, { chatId: a.chatId || '', videoId: a.videoId, title: a.title, state: 'connecting', error: '' });
    emit();
    openStream();
  }
  resumeChat();

  function openStream() {
    if (live.via === 'web' && live.videoId) return openWeb();
    if (!live.chatId) { live.via = 'web'; return live.videoId ? openWeb() : undefined; }
    return openApi();
  }

  function publish(m) {
    live.messages++;
    const role = m.role ?? (m.owner ? 'host' : m.moderator ? 'mod' : m.member ? 'member' : '');
    chat.publish({ id: `yt-${m.id}`, author: m.author, authorId: m.authorId, photo: m.photo, role, text: m.text, at: m.at || Date.now(), source: 'youtube' });
  }

  function chatEnded(error) {
    live.close?.();
    Object.assign(live, { state: 'ended', error, close: null });
    forgetChat();
    emit();
    checkBroadcast();
  }

  /** Quota-free reader (see youtube-chat-web.mjs). */
  function openWeb() {
    live.close = openWebChat({
      videoId: live.videoId,
      onLive: () => {
        Object.assign(live, { state: 'live', error: '', backoff: 3000, webFails: 0 });
        emit();
      },
      onMessages: (msgs) => msgs.forEach(publish),
      onEnded: () => chatEnded('The live chat has ended.'),
      onError: (e) => {
        live.close = null;
        console.error('[YouTube] web chat reader:', e.message);
        // YouTube changed its page: use the official reader instead (if we have the chat id).
        if (e instanceof WebChatFormatError && ++live.webFails >= 2 && live.chatId) {
          Object.assign(live, { via: 'api', pageToken: '', since: Date.now() });
        }
        retryLater(e.message);
      },
    });
  }

  /** Official StreamList reader: costs API quota while it is connected. */
  async function openApi() {
    let tok;
    try {
      tok = await token();
    } catch (e) {
      return retryLater(e.message);
    }
    live.close = openChatStream({
      token: tok,
      chatId: live.chatId,
      pageToken: live.pageToken,
      onPage: (page) => {
        if (live.state !== 'live') { live.state = 'live'; live.error = ''; live.backoff = 3000; emit(); }
        live.pageToken = page.nextPageToken || live.pageToken;
        for (const m of page.items) {
          if (m.type === 4) return chatEnded('The live chat has ended.');
          if (!m.id || !m.text) continue; // deletions, joins and other non-text events
          const at = Date.parse(m.publishedAt) || Date.now();
          // Switched over from the web reader: don't replay the backlog (old trivia answers…).
          if (live.since && at < live.since - 2000) continue;
          publish({ ...m, at });
        }
        if (page.offlineAt) chatEnded('The broadcast went offline.');
      },
      onError: (e) => {
        live.close = null;
        // Out of API quota: read chat the quota-free way until the stream ends.
        if (isQuota(e) && live.videoId) Object.assign(live, { via: 'web', webFails: 0, backoff: 1500 });
        retryLater(e.message);
      },
    });
  }

  function retryLater(message) {
    if (live.state === 'off' || live.state === 'ended') return;
    Object.assign(live, { state: 'reconnecting', error: message });
    emit();
    clearTimeout(live.retry);
    live.retry = setTimeout(openStream, live.backoff);
    live.backoff = Math.min(60_000, live.backoff * 2);
  }

  // ---- streaming ----
  /** The reusable stream input for vStream; created once on the channel. */
  async function ensureStream() {
    if (cfg.streamId) {
      const d = await api(`liveStreams?part=id,cdn,status&id=${cfg.streamId}`);
      if (d.items?.[0]) return d.items[0];
    }
    // Find our input by title. List *without* the cdn part: on channels with many
    // stream inputs, liveStreams.list with part=cdn and a large page fails with
    // a 500 "Internal error encountered" from YouTube. The key is fetched by id below.
    let found = null;
    let pageToken = '';
    for (let page = 0; page < 20 && !found; page++) {
      const q = new URLSearchParams({ part: 'id,snippet', mine: 'true', maxResults: '50', ...(pageToken ? { pageToken } : {}) });
      const list = await api(`liveStreams?${q}`);
      found = list.items?.find((x) => x.snippet?.title === 'vStream') ?? null;
      pageToken = list.nextPageToken || '';
      if (!pageToken) break;
    }
    let stream = found ? (await api(`liveStreams?part=id,snippet,cdn,status&id=${found.id}`)).items?.[0] : null;
    if (!stream) {
      stream = await api('liveStreams?part=id,snippet,cdn,status', {
        method: 'POST',
        // 'variable' lets YouTube take our 1080x1920 vertical feed as-is; it must be
        // paired with frameRate 'variable' (30fps + variable is rejected).
        body: { snippet: { title: 'vStream' }, cdn: { frameRate: 'variable', resolution: 'variable', ingestionType: 'rtmp' } },
      });
    }
    cfg = { ...cfg, streamId: stream.id };
    await save();
    return stream;
  }

  /** RTMP target for FFmpeg. Server-side only: the key never reaches the browser. */
  async function ingestTarget() {
    if (!cfg.refreshToken) throw new Error('Sign in with Google in the Stream panel first.');
    if (cfg.scope !== SCOPE) throw new Error('Sign in with Google again to allow streaming.');
    const input = (await ensureStream()).cdn?.ingestionInfo;
    if (!input?.ingestionAddress || !input.streamName) throw new Error('YouTube did not return a usable stream input.');
    return { rtmpUrl: input.ingestionAddress.replace(/\/+$/, ''), streamKey: input.streamName };
  }

  async function waitFor(check, seconds, message, job) {
    for (let i = 0; i < seconds / 3; i++) {
      if (job !== broadcast.job) throw new Error('cancelled');
      if (await check().catch(() => false)) return;
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new Error(message);
  }

  /** Called once FFmpeg is sending: create the broadcast, bind it, go live, read its chat. */
  async function goLive({ title, privacy }) {
    const job = ++broadcast.job;
    Object.assign(broadcast, { phase: 'waiting-feed', id: '', title: title || 'vStream live', error: '', watchUrl: '' });
    emit();
    try {
      const stream = await ensureStream();
      await waitFor(async () => (await api(`liveStreams?part=status&id=${stream.id}`)).items?.[0]?.status?.streamStatus === 'active',
        90, 'YouTube did not detect the feed in time.', job);
      broadcast.phase = 'creating';
      emit();
      const b = await api('liveBroadcasts?part=id,snippet,status,contentDetails', {
        method: 'POST',
        body: {
          snippet: { title: broadcast.title.slice(0, 100), scheduledStartTime: new Date(Date.now() + 60_000).toISOString() },
          status: { privacyStatus: ['public', 'unlisted', 'private'].includes(privacy) ? privacy : 'public', selfDeclaredMadeForKids: false },
          // 'low' latency (≈5–10 s behind instead of 15–30 s): chat games feel responsive.
          contentDetails: { monitorStream: { enableMonitorStream: false }, enableAutoStart: false, enableAutoStop: false, /* only you end it (here or on YouTube), never a feed hiccup */ enableDvr: true, recordFromStart: true, latencyPreference: 'low' },
        },
      });
      Object.assign(broadcast, { id: b.id, watchUrl: `https://www.youtube.com/watch?v=${b.id}` });
      if (job !== broadcast.job) return;
      await api(`liveBroadcasts/bind?${new URLSearchParams({ id: b.id, streamId: stream.id, part: 'id,contentDetails' })}`, { method: 'POST' });
      await api(`liveBroadcasts/transition?${new URLSearchParams({ id: b.id, broadcastStatus: 'live', part: 'id,status' })}`, { method: 'POST' });
      await waitFor(async () => (await api(`liveBroadcasts?part=status&id=${b.id}`)).items?.[0]?.status?.lifeCycleStatus === 'live',
        90, 'YouTube did not confirm the broadcast went live.', job);
      broadcast.phase = 'live';
      cfg = { ...cfg, activeBroadcast: { id: b.id, title: broadcast.title } };
      save().catch(() => {});
      watchBroadcast();
      emit();
      // Chat comes along automatically.
      clearTimeout(live.retry);
      live.close?.();
      Object.assign(live, { chatId: b.snippet.liveChatId, title: broadcast.title, videoId: b.id, close: null, via: 'web', webFails: 0, since: 0, pageToken: '', backoff: 3000 });
      if (live.chatId) { live.state = 'connecting'; emit(); rememberChat(); openStream(); }
    } catch (e) {
      if (e.message === 'cancelled' || job !== broadcast.job) return;
      Object.assign(broadcast, { phase: 'error', error: e.message });
      emit();
    }
  }

  // ---- watching for "End stream" on YouTube ----
  const endedListeners = new Set();
  let watchTimer = null;
  function onBroadcastEnded(fn) { endedListeners.add(fn); }
  let watchDelay = 30_000;
  function watchBroadcast() {
    clearTimeout(watchTimer);
    watchTimer = setTimeout(async () => {
      await checkBroadcast();
      if (broadcast.phase === 'live') watchBroadcast();
    }, watchDelay);
  }
  async function checkBroadcast() {
    const id = broadcast.id;
    if (!id || broadcast.phase !== 'live') return;
    try {
      const st = (await api(`liveBroadcasts?part=status&id=${id}`)).items?.[0]?.status?.lifeCycleStatus;
      watchDelay = 30_000;
      if (st && st !== 'complete' && st !== 'revoked') return;
      if (id !== broadcast.id || broadcast.phase !== 'live') return;
      console.log(`[YouTube] broadcast ${id} was ended on YouTube (${st || 'deleted'})`);
      clearTimeout(watchTimer);
      Object.assign(broadcast, { phase: 'ended', error: '' });
      stopChat();
      forgetBroadcast();
      emit();
      endedListeners.forEach((fn) => fn());
    } catch (e) {
      // Network blip: check again next time. Out of quota: check rarely (1 unit each) until it resets.
      watchDelay = isQuota(e) ? 5 * 60_000 : 30_000;
    }
  }
  function forgetBroadcast() {
    if (!cfg.activeBroadcast) return;
    const { activeBroadcast: _drop, ...rest } = cfg;
    cfg = rest;
    save().catch(() => {});
  }

  /** After a backend restart mid-stream: carry on with the broadcast that was live. */
  function adoptBroadcast() {
    const a = cfg.activeBroadcast;
    if (!a?.id) return;
    Object.assign(broadcast, { phase: 'live', id: a.id, title: a.title || '', error: '', watchUrl: `https://www.youtube.com/watch?v=${a.id}` });
    watchBroadcast();
    emit();
    checkBroadcast();
  }

  /**
   * End the broadcast we started and stop reading its chat. Only on "End stream"
   * in vStream — or { orphan: true } on startup after a power-off, for the one
   * left behind.
   */
  async function endBroadcast({ orphan = false } = {}) {
    if (orphan && !broadcast.id && cfg.activeBroadcast?.id) broadcast.id = cfg.activeBroadcast.id;
    const id = broadcast.id;
    broadcast.job++;
    clearTimeout(watchTimer);
    forgetBroadcast();
    stopChat();
    if (!id) {
      Object.assign(broadcast, { phase: 'idle', error: '' });
      emit();
      return;
    }
    broadcast.phase = 'ending';
    emit();
    try {
      const st = (await api(`liveBroadcasts?part=status&id=${id}`)).items?.[0]?.status?.lifeCycleStatus;
      if (st === 'live' || st === 'testing') {
        await api(`liveBroadcasts/transition?${new URLSearchParams({ id, broadcastStatus: 'complete', part: 'id,status' })}`, { method: 'POST' });
      }
      Object.assign(broadcast, { phase: 'ended', error: '' });
    } catch (e) {
      Object.assign(broadcast, { phase: 'error', error: `Could not end the broadcast: ${e.message}` });
    }
    emit();
  }

  // ---- numbers for the stats panel (stats.mjs) ----
  const metrics = {
    /** The live video to measure: our broadcast, or the chat you attached. */
    videoId: () => (broadcast.phase === 'live' && broadcast.id) || live.videoId || '',
    title: () => broadcast.title || live.title || '',
    /** Viewers + likes, quota-free. */
    live: (videoId) => fetchLiveMetadata(videoId),
    /** Views, likes, viewers: 1 quota unit. */
    async video(videoId) {
      const v = (await api(`videos?part=statistics,liveStreamingDetails&id=${videoId}`)).items?.[0];
      if (!v) return null;
      const num = (x) => (x == null ? null : Number(x));
      return { views: num(v.statistics?.viewCount), likes: num(v.statistics?.likeCount), viewers: num(v.liveStreamingDetails?.concurrentViewers) };
    },
    /** YouTube's ingest health for our stream input (what "Stream health" shows): 1 unit. */
    async health() {
      if (!cfg.streamId) return null;
      const h = (await api(`liveStreams?part=status&id=${cfg.streamId}`)).items?.[0]?.status?.healthStatus;
      if (!h) return null;
      return { status: h.status || 'noData', issues: (h.configurationIssues || []).map((i) => ({ severity: i.severity, reason: i.reason, description: i.description })) };
    },
    /** Channel subscribers (YouTube rounds big numbers): 1 unit. */
    async subscribers() {
      const c = (await api('channels?part=statistics&mine=true')).items?.[0];
      return c?.statistics?.hiddenSubscriberCount ? null : Number(c?.statistics?.subscriberCount ?? NaN) || null;
    },
    connected: () => Boolean(cfg.refreshToken),
  };

  /** Live chat we can post to right now (needs the API chat id), or ''. */
  const postableChat = () => (live.state === 'live' && cfg.refreshToken && cfg.scope === SCOPE ? live.chatId : '');
  /** Posts a line in the live chat as the signed-in channel (50 API quota units). */
  async function sendChat(text) {
    const liveChatId = postableChat();
    if (!liveChatId) throw new Error('No YouTube live chat to post in.');
    await api('liveChatMessages?part=snippet', { method: 'POST', body: { snippet: { liveChatId, type: 'textMessageEvent', textMessageDetails: { messageText: String(text).slice(0, 200) } } } });
  }

  return { metrics, status, sendChat, canPost: () => Boolean(postableChat()), setCredentials, importFromDeck, authUrl, finishAuth, finishFromAddress, disconnect, startChat, stopChat, ingestTarget, goLive, endBroadcast, onBroadcastEnded, adoptBroadcast };
}
