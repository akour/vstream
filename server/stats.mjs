import { readJson, writeJson } from './storage.mjs';

/**
 * Stream stats for the studio's stats panel, so you don't need YouTube Studio open.
 *
 * While a stream runs, a sample is taken every 15 s:
 *   viewers + likes  — quota-free (youtube.com's own watch-page data)
 *   chat messages    — counted here from the chat feed
 *   fps + bitrate    — from FFmpeg
 * and, sparingly, from the YouTube Data API (1 quota unit each):
 *   views every 2 min, YouTube's ingest health every 2 min, subscribers every 10 min
 *   (all paused for 15 min after a "quota exceeded").
 *
 * The running stream is saved every minute (survives an app restart); finished
 * streams are kept as summaries for "Past streams".
 */

const CURRENT = 'stats-current.json';
const HISTORY = 'stats-history.json';
const SAMPLE_MS = 15_000;
const VIEWS_MS = 2 * 60_000;
const HEALTH_MS = 2 * 60_000;
const SUBS_MS = 10 * 60_000;
const QUOTA_PAUSE_MS = 15 * 60_000;
const LIVE_STATES = new Set(['starting', 'live', 'reconnecting']);

const isQuota = (e) => /quota|exhausted/i.test(e?.message || '');
const kbps = (b) => { const n = parseFloat(b); return Number.isFinite(n) ? Math.round(n) : null; };

export async function createStats({ chat, ingest, youtube, cards, onChange, now = Date.now }) {
  let session = await readJson(CURRENT, null);
  let history = await readJson(HISTORY, []);
  let chatters = new Set(session?.chatters || []);
  let pendingChat = 0;
  const due = { views: 0, health: 0, subs: 0 };
  let apiPausedUntil = 0;

  function newSession(st) {
    const t = now();
    return {
      startedAt: st.startedAt || t,
      destination: st.destination || '',
      videoId: '',
      title: '',
      samples: [], // { t, v: viewers, l: likes, c: chat msgs in the interval, f: fps, b: kbps }
      views: [], // { t, n } (every 2 min)
      messages: 0,
      chatters: [],
      peak: null,
      likes: null,
      viewsNow: null,
      subsStart: null,
      subsNow: null,
      health: null,
      restarts: 0,
      cardsStart: cards?.state().count ?? 0,
      cardsNow: cards?.state().count ?? 0,
    };
  }

  chat.subscribe((msg) => {
    if (!session) return;
    pendingChat++;
    session.messages++;
    chatters.add(msg.authorId);
  });

  function summary(s = session) {
    if (!s) return null;
    const vs = s.samples.map((x) => x.v).filter((v) => v != null);
    const last = s.samples[s.samples.length - 1];
    const end = s.endedAt || now();
    const recent = s.samples.filter((x) => x.t > end - 5 * 60_000);
    const recentMin = Math.max(1, Math.min(5, (end - s.startedAt) / 60_000));
    return {
      startedAt: s.startedAt,
      endedAt: s.endedAt || null,
      seconds: Math.round((end - s.startedAt) / 1000),
      destination: s.destination,
      videoId: s.videoId,
      title: s.title,
      viewers: last?.v ?? null,
      peak: s.peak,
      avgViewers: vs.length ? Math.round(vs.reduce((a, b) => a + b, 0) / vs.length) : null,
      likes: s.likes,
      views: s.viewsNow,
      subscribers: s.subsNow,
      subsGained: s.subsNow != null && s.subsStart != null ? s.subsNow - s.subsStart : null,
      messages: s.messages,
      chatters: s.endedAt ? s.chatters.length : chatters.size,
      chatPerMin: Math.round((recent.reduce((a, x) => a + x.c, 0) / recentMin) * 10) / 10,
      cards: Math.max(0, (s.cardsNow ?? 0) - (s.cardsStart ?? 0)),
      health: s.health,
      fps: last?.f ?? null,
      kbps: last?.b ?? null,
      restarts: s.restarts,
    };
  }

  /** A small viewer curve for the past-streams list (≤ 60 points). */
  function curve(s) {
    const step = Math.max(1, Math.ceil(s.samples.length / 60));
    const out = [];
    for (let i = 0; i < s.samples.length; i += step) out.push(s.samples[i].v ?? 0);
    return out;
  }

  let saveTimer = null;
  function save() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const data = session ? { ...session, chatters: [...chatters] } : null;
      writeJson(CURRENT, data).catch((e) => console.error('[stats] save failed', e.message));
    }, 60_000);
  }

  async function finish() {
    const s = session;
    session = null;
    s.endedAt = s.samples[s.samples.length - 1]?.t || now();
    s.chatters = [...chatters];
    chatters = new Set();
    // Very short tries (test recordings, false starts) aren't worth keeping.
    if (s.endedAt - s.startedAt >= 60_000) {
      history = [{ ...summary(s), curve: curve(s) }, ...history].slice(0, 100);
      await writeJson(HISTORY, history).catch((e) => console.error('[stats] history save failed', e.message));
    }
    clearTimeout(saveTimer);
    saveTimer = null;
    await writeJson(CURRENT, null).catch(() => {});
    onChange?.();
  }

  async function api(kind, fn) {
    const t = now();
    if (t < apiPausedUntil || t < due[kind]) return undefined;
    due[kind] = t + { views: VIEWS_MS, health: HEALTH_MS, subs: SUBS_MS }[kind];
    try {
      return await fn();
    } catch (e) {
      if (isQuota(e)) apiPausedUntil = t + QUOTA_PAUSE_MS;
      return undefined;
    }
  }

  let ticking = false;
  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const st = ingest.status();
      const running = LIVE_STATES.has(st.state);
      if (session && (!running || (st.startedAt && st.startedAt !== session.startedAt))) await finish();
      if (!running) return;
      if (!session) {
        session = newSession(st);
        chatters = new Set();
        pendingChat = 0;
      }
      const s = session;
      // The YouTube video being measured: our broadcast, or a chat you attached (e.g. custom RTMP to YouTube).
      if (youtube) {
        s.videoId = youtube.metrics.videoId() || s.videoId;
        s.title = youtube.metrics.title() || s.title;
      }
      const sample = { t: now(), v: null, l: null, c: pendingChat, f: st.stats?.fps ?? null, b: kbps(st.stats?.bitrate) };
      pendingChat = 0;
      if (s.videoId) {
        const m = await youtube.metrics.live(s.videoId).catch(() => null);
        if (m) {
          sample.v = m.viewers;
          sample.l = m.likes;
        }
      }
      if (s.videoId && youtube.metrics.connected()) {
        const v = await api('views', () => youtube.metrics.video(s.videoId));
        if (v) {
          if (v.views != null) { s.viewsNow = v.views; s.views.push({ t: sample.t, n: v.views }); }
          if (sample.v == null && v.viewers != null) sample.v = v.viewers; // quota-free read failed
          if (sample.l == null && v.likes != null) sample.l = v.likes;
        }
        const h = s.destination === 'youtube' ? await api('health', () => youtube.metrics.health()) : undefined;
        if (h) s.health = { ...h, at: sample.t };
        const subs = await api('subs', () => youtube.metrics.subscribers());
        if (subs != null) {
          if (s.subsStart == null) s.subsStart = subs;
          s.subsNow = subs;
        }
      }
      if (sample.v != null) s.peak = Math.max(s.peak ?? 0, sample.v);
      if (sample.l != null) s.likes = sample.l;
      s.restarts = st.restarts || 0;
      s.cardsNow = cards?.state().count ?? s.cardsNow;
      if (s.cardsNow < s.cardsStart) s.cardsStart = 0; // "New collection" mid-stream
      s.samples.push(sample);
      if (s.samples.length > 4 * 60 * 24) s.samples.shift(); // a day at 15 s
      save();
      onChange?.();
    } catch (e) {
      console.error('[stats]', e.message);
    } finally {
      ticking = false;
    }
  }
  setInterval(tick, SAMPLE_MS).unref();
  setTimeout(tick, 3000).unref();

  return {
    /** Everything the stats panel shows. */
    state() {
      return {
        live: !!session,
        summary: summary(),
        samples: session?.samples ?? [],
        views: session?.views ?? [],
        history: history.slice(0, 20),
        sampleMs: SAMPLE_MS,
        quotaPaused: now() < apiPausedUntil,
      };
    },
  };
}
