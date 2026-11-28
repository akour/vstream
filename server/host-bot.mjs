import { readJson, writeJson } from './storage.mjs';
import { foldArabic } from './games/arabic.mjs';

/**
 * The host bot: one clearly named helper in the live chat (like Nightbot), never
 * a fake viewer. It says only useful things, and holds back:
 *  - game moments: a game starts (how to play), a boss appears (the weak spot
 *    word), a winner. Never while a question or vote is open, except the one
 *    line that starts it.
 *  - "!games" / "!help": how to play what's on, at most once a minute.
 *  - a tip when chat has been quiet a while (default 3 min), at most every 5 min,
 *    and never while chat is busy.
 *  - never two lines within 45 s, never the same line twice in a row.
 *
 * Where it posts: your YouTube live chat (as your channel; 50 API quota units a
 * line, so ~1 line a minute at most is cheap) or your Facebook live video (a
 * comment as your Page). With neither to post in, it "posts" only in vStream's
 * chat list, so you can rehearse with it.
 * Its own lines never reach the games (chat.mjs: bot messages).
 */

const FILE = 'host-bot.json';
export const BOT_DEFAULTS = { enabled: false, name: 'vStream Bot', quietSeconds: 180, tipEverySeconds: 300 };
const MIN_GAP_MS = 45_000;
const HELP_GAP_MS = 60_000;
const BUSY = 4; // this many viewer messages in the last minute = chat is busy: no tips

/** Everything the bot says, in the games' language. */
const LINES = {
  en: {
    how: {
      trivia: 'Trivia: answer with A, B, C or D. Faster right answers score more.',
      first: 'Which Came First?: type 1 or 2 for the one that came first.',
      boss: 'Boss Raid: every message attacks the boss. Type the weak spot word for 3× damage.',
      cards: 'Fan Cards: say hi to get your own card on stream.',
    },
    tips: [
      'Type !games any time to see how to play.',
      'New here? Say hi 👋 and you are in the next game.',
      'Points add up across rounds: the leaderboard shows the top players.',
    ],
    none: 'No game right now. Games here: Trivia, Which Came First?, Boss Raid and Fan Cards.',
    triviaStart: (how) => `Trivia is starting! ${how}`,
    triviaWinner: (name, points) => `🏆 Trivia winner: ${name} with ${points} points! GG everyone.`,
    firstStart: 'Which Came First? is on! Type 1 or 2 for the one that came first.',
    bossAppears: (b, weak) => `${b.emoji} ${b.name} appeared! Every message attacks. Type ${weak} for 3× damage.`,
    bossDown: (name, last, mvp) => `🏆 ${name} is down!${last ? ` Last hit: ${last}.` : ''}${mvp ? ` MVP: ${mvp}.` : ''}`,
    bossEscaped: (name) => `💨 ${name} got away! Next one will be ready soon.`,
    theBoss: 'The boss',
  },
  ar: {
    how: {
      trivia: 'المسابقة: جاوب بـ أ أو ب أو ج أو د. الإجابة الصحيحة الأسرع تكسب نقاطًا أكثر.',
      first: 'أيهما جاء أولًا؟: اكتب 1 أو 2 للذي جاء أولًا.',
      boss: 'معركة الزعيم: كل رسالة هجوم على الزعيم. اكتب كلمة نقطة الضعف لضرر ×3.',
      cards: 'بطاقات المعجبين: سلّم في الشات وتظهر بطاقتك على البث.',
    },
    tips: [
      'اكتب !العاب في أي وقت لتعرف طريقة اللعب.',
      'جديد هنا؟ سلّم 👋 وادخل اللعبة القادمة.',
      'النقاط تتجمع بين الجولات: لوحة الصدارة تعرض الأفضل.',
    ],
    none: 'لا توجد لعبة الآن. الألعاب هنا: المسابقة، أيهما جاء أولًا؟، معركة الزعيم، وبطاقات المعجبين.',
    triviaStart: (how) => `بدأت المسابقة! ${how.split(': ')[1]}`,
    triviaWinner: (name, points) => `🏆 الفائز في المسابقة: ${name} بـ ${points} نقطة! أحسنتم جميعًا.`,
    firstStart: 'بدأت "أيهما جاء أولًا؟"! اكتب 1 أو 2 للذي جاء أولًا.',
    bossAppears: (b, weak) => `${b.emoji} ظهر ${b.name}! كل رسالة هجوم. اكتب «${weak}» لضرر ×3.`,
    bossDown: (name, last, mvp) => `🏆 سقط ${name}!${last ? ` الضربة الأخيرة: ${last}.` : ''}${mvp ? ` الأفضل: ${mvp}.` : ''}`,
    bossEscaped: (name) => `💨 هرب ${name}! الزعيم القادم قريبًا.`,
    theBoss: 'الزعيم',
  },
};
/** "!games" and friends, in English or Arabic ("!العاب", "!مساعدة"). */
const ASKS_HELP = (text) => /^!(games?|help|play|how)\b/i.test(text.trim()) || /^!\s*(العاب|الالعاب|مساعده|المساعده|ساعدوني|كيف)/.test(foldArabic(text.trim()));

export function createHostBot({ chat, youtube, facebook, lang, games, onChange, now = Date.now }) {
  const L = () => LINES[lang?.get() === 'ar' ? 'ar' : 'en'];
  const outs = [['youtube', youtube], ['facebook', facebook]].filter(([, o]) => o);
  const postTo = () => outs.find(([, o]) => o.canPost?.()) || null;
  let settings = { ...BOT_DEFAULTS };
  let changed = false; // a change made before the saved settings loaded wins
  readJson(FILE, {}).then((s) => { if (!changed) settings = sanitize({ ...BOT_DEFAULTS, ...s }); }).catch(() => {});
  const viewerTimes = []; // when viewers (not the bot) wrote, last minute
  let lastViewerAt = now();
  let lastSaid = { text: '', at: 0 };
  let lastHelpAt = 0;
  let lastTipAt = 0;
  let tipIdx = 0;
  let prev = null; // last seen game phases
  let sending = Promise.resolve();
  const log = []; // recent lines, for the studio

  function sanitize(s) {
    return {
      enabled: !!s.enabled,
      name: String(s.name || BOT_DEFAULTS.name).trim().slice(0, 30) || BOT_DEFAULTS.name,
      quietSeconds: Math.max(60, Math.min(1800, Math.round(+s.quietSeconds) || BOT_DEFAULTS.quietSeconds)),
      tipEverySeconds: Math.max(120, Math.min(3600, Math.round(+s.tipEverySeconds) || BOT_DEFAULTS.tipEverySeconds)),
    };
  }

  /** Says a line if the rules allow. force: game moments skip the "quiet" rule but not the 45 s gap. */
  function say(text, { important = false } = {}) {
    const t = now();
    if (!settings.enabled) return false;
    if (text === lastSaid.text) return false;
    if (t - lastSaid.at < (important ? MIN_GAP_MS / 3 : MIN_GAP_MS)) return false;
    lastSaid = { text, at: t };
    const line = `🤖 ${text}`;
    const out = postTo();
    const where = out ? out[0] : 'preview';
    log.push({ text: line, at: t, where });
    if (log.length > 20) log.shift();
    onChange?.();
    if (out) {
      chat.markOwn(line);
      sending = sending.then(() => out[1].sendChat(line)).catch((e) => {
        console.error('[host bot] could not post:', e.message);
        chat.publish({ author: settings.name, text: line, source: 'bot', role: 'host' }); // still show it here
      });
    } else {
      chat.publish({ author: settings.name, text: line, source: 'bot', role: 'host' });
    }
    return true;
  }

  chat.subscribe((m) => {
    if (m.bot) return;
    const t = now();
    lastViewerAt = t;
    viewerTimes.push(t);
    while (viewerTimes.length && viewerTimes[0] < t - 60_000) viewerTimes.shift();
    if (ASKS_HELP(m.text) && t - lastHelpAt > HELP_GAP_MS) {
      const on = activeGames();
      const text = on.length ? on.map((g) => L().how[g]).join(' ') : L().none;
      if (say(text, { important: true })) lastHelpAt = t;
    }
  });

  function phases() {
    const tr = games.trivia.studioState();
    const fi = games.first.state();
    const bo = games.boss.state();
    return { trivia: tr.phase, first: fi.phase, boss: bo.phase, cards: games.cards.state().running, tr, fi, bo };
  }
  function activeGames(p = phases()) {
    const on = [];
    if (!['idle', 'finished'].includes(p.trivia)) on.push('trivia');
    if (p.first !== 'idle') on.push('first');
    if (p.boss !== 'idle') on.push('boss');
    if (p.cards) on.push('cards');
    return on;
  }
  /** A question, vote or fight is open: only the line that starts it may be said. */
  const roundOpen = (p) => ['question', 'checking', 'waiting', 'reveal', 'loading'].includes(p.trivia) || ['question', 'reveal'].includes(p.first) || ['fight', 'overtime', 'intro'].includes(p.boss);

  function tick() {
    const p = phases();
    const was = prev;
    prev = p;
    if (!was || !settings.enabled) return;
    // Game moments
    const T = L();
    if (['idle', 'finished'].includes(was.trivia) && !['idle', 'finished'].includes(p.trivia)) return void say(T.triviaStart(T.how.trivia), { important: true });
    if (was.trivia !== 'finished' && p.trivia === 'finished') {
      const w = p.tr.fullLeaderboard?.[0];
      if (w) return void say(T.triviaWinner(w.name, w.points), { important: true });
    }
    if (was.first === 'idle' && p.first !== 'idle') return void say(T.firstStart, { important: true });
    if (was.boss !== 'fight' && p.boss === 'fight' && p.bo.boss) return void say(T.bossAppears(p.bo.boss, p.bo.weak), { important: true });
    if (was.boss !== 'defeated' && p.boss === 'defeated' && p.bo.result) {
      const r = p.bo.result;
      return void say(T.bossDown(p.bo.boss?.name || T.theBoss, r.lastHit?.name, r.mvp?.name), { important: true });
    }
    if (was.boss !== 'escaped' && p.boss === 'escaped') return void say(T.bossEscaped(p.bo.boss?.name || T.theBoss), { important: true });
    if (!was.cards && p.cards && !activeGames(p).some((g) => g !== 'cards')) return void say(T.how.cards, { important: true });
    // Quiet chat: one tip, rarely
    const t = now();
    if (roundOpen(p)) return;
    if (viewerTimes.filter((x) => x > t - 60_000).length >= BUSY) return;
    if (t - lastViewerAt < settings.quietSeconds * 1000) return;
    if (t - lastTipAt < settings.tipEverySeconds * 1000) return;
    const on = activeGames(p);
    const pool = [...on.map((g) => T.how[g]), ...T.tips];
    const text = pool[tipIdx++ % pool.length];
    if (say(text)) lastTipAt = t;
  }
  const timer = setInterval(tick, 2000);
  timer.unref?.();

  return {
    state: () => ({ settings, log: log.slice(-8), canPost: !!postTo(), postsTo: postTo()?.[0] || '' }),
    async updateSettings(patch) {
      changed = true;
      settings = sanitize({ ...settings, ...patch });
      if (patch.enabled) { lastViewerAt = now(); lastTipAt = now(); } // don't fire a tip the moment it's switched on
      await writeJson(FILE, settings);
      onChange?.();
      return settings;
    },
    tick, // for tests
  };
}
