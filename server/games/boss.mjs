import { readJson, writeJson } from '../storage.mjs';
import { foldArabic } from './arabic.mjs';

/**
 * Boss Raid: a big boss appears on stream and the whole chat fights it.
 *
 *  - Every chat message is an attack (one per viewer every 1.2 s, so spam doesn't win).
 *  - Each boss has a weak spot word for every phase (FIRE, INK…). A message with
 *    that word hits 3× harder. The word changes at 66% and 33% health.
 *  - Its health is set when it appears, from how many people chatted lately, and
 *    grows with every extra fighter who joins in, so a small chat and a big one
 *    both get a fight that lasts.
 *  - Beat it before the clock runs out: everyone who hit it scores their damage,
 *    plus a bonus for the last hit and the top hitter. Too slow, and it escapes.
 *  - Then the leaderboard, and the next boss, one level up.
 *
 * Viewers see the stream late: when the clock runs out, hits still count for the
 * stream delay (they're judged by when they were sent).
 */

const FILE = 'boss.json';

/** `ar`: the boss's Arabic name and weak spot words (short, everyday words, easy to type). */
export const BOSSES = [
  { name: 'Ember Wyrm', emoji: '🐉', color: '#ff6a3d', words: ['FIRE', 'CLAW', 'SCALE'], ar: { name: 'تنين الجمر', words: ['نار', 'مخلب', 'جمر'] } },
  { name: 'Deep Kraken', emoji: '🐙', color: '#a855f7', words: ['INK', 'TIDE', 'ANCHOR'], ar: { name: 'كراكن الأعماق', words: ['حبر', 'مد', 'مرساة'] } },
  { name: 'Glitch Lord', emoji: '👾', color: '#22d3ee', words: ['BUG', 'PIXEL', 'REBOOT'], ar: { name: 'سيد الخلل', words: ['خلل', 'بكسل', 'فيروس'] } },
  { name: 'Frost Mammoth', emoji: '🦣', color: '#7dd3fc', words: ['ICE', 'TUSK', 'SNOW'], ar: { name: 'ماموث الصقيع', words: ['جليد', 'ناب', 'ثلج'] } },
  { name: 'Spore Titan', emoji: '🍄', color: '#f43f5e', words: ['SPORE', 'ROOT', 'CAP'], ar: { name: 'عملاق الفطر', words: ['فطر', 'جذر', 'بذور'] } },
  { name: 'Mecha Prime', emoji: '🤖', color: '#94a3b8', words: ['BOLT', 'GEAR', 'LASER'], ar: { name: 'الروبوت الأعظم', words: ['برغي', 'ترس', 'ليزر'] } },
  { name: 'Phantom King', emoji: '👻', color: '#c4b5fd', words: ['BOO', 'LIGHT', 'SALT'], ar: { name: 'ملك الأشباح', words: ['بخ', 'نور', 'ملح'] } },
  { name: 'Megalodon', emoji: '🦈', color: '#38bdf8', words: ['BITE', 'FIN', 'WAVE'], ar: { name: 'ميغالودون', words: ['عضة', 'زعنفة', 'موجة'] } },
  { name: 'Cactus Giant', emoji: '🌵', color: '#4ade80', words: ['SPIKE', 'SAND', 'BLOOM'], ar: { name: 'عملاق الصبار', words: ['شوك', 'رمل', 'زهرة'] } },
  { name: 'Lava Golem', emoji: '🌋', color: '#fb923c', words: ['ROCK', 'MAGMA', 'ASH'], ar: { name: 'غولم الحمم', words: ['صخر', 'حمم', 'رماد'] } },
];

export const DIFFICULTY = { easy: 160, normal: 260, hard: 420 }; // health per recent chatter

export const DEFAULT_SETTINGS = {
  fightSeconds: 120,
  difficulty: 'normal',
  delaySeconds: 15,
  introSeconds: 4,
  resultSeconds: 9,
  leaderboardSeconds: 8,
};

function clampSettings(s) {
  const num = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);
  return {
    fightSeconds: num(s.fightSeconds, 30, 600, DEFAULT_SETTINGS.fightSeconds),
    difficulty: s.difficulty in DIFFICULTY ? s.difficulty : DEFAULT_SETTINGS.difficulty,
    delaySeconds: num(s.delaySeconds, 0, 60, DEFAULT_SETTINGS.delaySeconds),
    introSeconds: num(s.introSeconds, 2, 15, DEFAULT_SETTINGS.introSeconds),
    resultSeconds: num(s.resultSeconds, 4, 30, DEFAULT_SETTINGS.resultSeconds),
    leaderboardSeconds: num(s.leaderboardSeconds, 0, 30, DEFAULT_SETTINGS.leaderboardSeconds),
  };
}

const COOLDOWN_MS = 1200;
const RECENT_MS = 5 * 60_000; // "recent chatters" sets the boss's health
const MIN_FIGHTERS = 3;
const LAST_HIT_BONUS = 150;
const MVP_BONUS = 100;

/**
 * True when the message names the weak spot word (as a word, any case). Arabic:
 * any spelling (hamza, ة/ه, diacritics), also with "ال", "و" or "ب" in front ("النار", "بالنار").
 */
export function hitsWeakSpot(text, word) {
  if (!word) return false;
  const w = foldArabic(word).toLowerCase();
  const words = foldArabic(text).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.some((t) => t === w || (/^\p{Script=Arabic}/u.test(w) && /^(ال|و|ب|ف|وال|بال|فال)$/.test(t.slice(0, t.length - w.length)) && t.endsWith(w)));
}

/** One attack: 8–16, crits (8%) ×2.5, the weak spot ×3. */
export function rollDamage(weak, rand = Math.random) {
  let dmg = 8 + Math.floor(rand() * 9);
  const crit = rand() < 0.08;
  if (crit) dmg = Math.round(dmg * 2.5);
  if (weak) dmg *= 3;
  return { dmg, crit };
}

/** Health one fighter is worth: difficulty × fight length, a bit more each level. */
export function hpPerFighter(level, settings) {
  const per = DIFFICULTY[settings.difficulty] ?? DIFFICULTY.normal;
  return Math.round((per * (settings.fightSeconds / DEFAULT_SETTINGS.fightSeconds) * (1 + 0.12 * (level - 1))) / 10) * 10;
}
/** Health for a new boss: recent chatters (at least 3) × what each is worth. */
export function bossHp(fighters, level, settings) {
  return Math.max(300, Math.max(MIN_FIGHTERS, fighters) * hpPerFighter(level, settings));
}

export async function createBoss({ chat, lang, onChange, now = Date.now }) {
  const saved = await readJson(FILE, {});
  let settings = clampSettings({ ...DEFAULT_SETTINGS, ...saved.settings });
  /** authorId -> { name, photo, points, damage, kills, lastHits } */
  const scores = new Map(Object.entries(saved.scores || {}));
  const seen = new Map(); // authorId -> last message time (recent chatters)
  let timer = null;
  let order = [];

  const game = {
    phase: 'idle', // idle | intro | fight | overtime | defeated | escaped | leaderboard
    level: 0,
    boss: null,
    hp: 0,
    maxHp: 0,
    startedAt: 0,
    endsAt: 0, // the clock on screen runs out
    acceptUntil: 0, // + stream delay
    phaseEndsAt: 0,
    planned: 0,
    fighters: new Map(), // authorId -> { name, photo, dmg, hits, lastAt }
    hits: [], // newest first, for the damage numbers
    hitNo: 0,
    result: null,
  };

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => writeJson(FILE, { settings, scores: Object.fromEntries(scores) }).catch((e) => console.error('Saving boss failed', e)), 500);
  }
  function schedule(ms, fn) {
    clearTimeout(timer);
    timer = setTimeout(fn, Math.max(0, ms));
  }
  function nextBoss() {
    if (!order.length) order = BOSSES.map((_, i) => i).sort(() => Math.random() - 0.5);
    return BOSSES[order.pop()];
  }
  function recentFighters() {
    const t = now();
    let n = 0;
    for (const [id, at] of seen) {
      if (t - at > RECENT_MS) seen.delete(id);
      else n++;
    }
    return n;
  }
  const stage = () => (game.hp > game.maxHp * 0.66 ? 0 : game.hp > game.maxHp * 0.33 ? 1 : 2);

  function spawn() {
    const t = now();
    game.level += 1;
    game.boss = nextBoss();
    game.planned = Math.max(MIN_FIGHTERS, recentFighters()); // fighters its health is made for
    game.maxHp = bossHp(game.planned, game.level, settings);
    game.hp = game.maxHp;
    game.fighters = new Map();
    game.hits = [];
    game.result = null;
    game.phase = 'intro';
    game.phaseEndsAt = t + settings.introSeconds * 1000;
    schedule(settings.introSeconds * 1000, fight);
    onChange?.();
  }

  function fight() {
    const t = now();
    game.phase = 'fight';
    game.startedAt = t;
    game.endsAt = t + settings.fightSeconds * 1000;
    game.acceptUntil = game.endsAt + settings.delaySeconds * 1000;
    game.phaseEndsAt = game.endsAt;
    schedule(game.endsAt - t, () => {
      // Out of time on screen: late hits (stream delay) can still finish it.
      if (settings.delaySeconds > 0) {
        game.phase = 'overtime';
        game.phaseEndsAt = game.acceptUntil;
        schedule(game.acceptUntil - now(), () => finish(false));
        onChange?.();
      } else finish(false);
    });
    onChange?.();
  }

  function finish(won, lastHit) {
    const ranked = [...game.fighters.entries()].sort((a, b) => b[1].dmg - a[1].dmg);
    const mvpId = ranked[0]?.[0];
    const rewards = [];
    if (won) {
      for (const [id, f] of ranked) {
        const s = scores.get(id) ?? { name: f.name, photo: f.photo, points: 0, damage: 0, kills: 0, lastHits: 0 };
        s.name = f.name;
        s.photo = f.photo || s.photo;
        let pts = f.dmg;
        if (id === lastHit?.id) { pts += LAST_HIT_BONUS; s.lastHits += 1; }
        if (id === mvpId) pts += MVP_BONUS;
        s.points += pts;
        s.damage += f.dmg;
        s.kills += 1;
        scores.set(id, s);
        rewards.push({ name: f.name, points: pts });
      }
      save();
    }
    const mvp = ranked[0] && { name: ranked[0][1].name, photo: ranked[0][1].photo, dmg: ranked[0][1].dmg };
    game.result = {
      won,
      lastHit: won && lastHit ? { name: lastHit.name, photo: lastHit.photo } : null,
      mvp,
      fighters: ranked.length,
      hits: ranked.reduce((n, [, f]) => n + f.hits, 0),
      dealt: game.maxHp - game.hp,
      seconds: Math.round((now() - game.startedAt) / 1000),
      rewards: rewards.slice(0, 8),
    };
    game.phase = won ? 'defeated' : 'escaped';
    game.phaseEndsAt = now() + settings.resultSeconds * 1000;
    schedule(settings.resultSeconds * 1000, () => {
      if (settings.leaderboardSeconds > 0) {
        game.phase = 'leaderboard';
        game.phaseEndsAt = now() + settings.leaderboardSeconds * 1000;
        schedule(settings.leaderboardSeconds * 1000, spawn);
        onChange?.();
      } else spawn();
    });
    onChange?.();
  }

  chat.subscribe((msg) => {
    const id = msg.authorId || msg.author;
    seen.set(id, msg.at || now());
    if (game.phase !== 'fight' && game.phase !== 'overtime') return;
    const at = msg.at || now();
    if (at < game.startedAt || at > game.acceptUntil) return;
    let f = game.fighters.get(id);
    if (!f) {
      f = { name: msg.author, photo: msg.photo || '', dmg: 0, hits: 0, lastAt: 0 };
      // More fighters than its health was made for: the boss grows stronger.
      if (game.fighters.size >= game.planned) {
        const more = hpPerFighter(game.level, settings);
        game.maxHp += more;
        game.hp += more;
      }
    }
    if (at - f.lastAt < COOLDOWN_MS) return;
    f.lastAt = at;
    f.name = msg.author;
    f.photo = msg.photo || f.photo;
    // The word on screen, in either language: viewers may type the other one.
    const weak = hitsWeakSpot(msg.text, game.boss.words[stage()]) || hitsWeakSpot(msg.text, game.boss.ar?.words[stage()]);
    const { dmg, crit } = rollDamage(weak);
    const dealt = Math.min(dmg, game.hp);
    f.dmg += dealt;
    f.hits += 1;
    game.fighters.set(id, f);
    game.hp -= dealt;
    game.hits = [{ id: ++game.hitNo, name: msg.author, dmg, crit, weak }, ...game.hits].slice(0, 16);
    if (game.hp <= 0) {
      game.hp = 0;
      clearTimeout(pending);
      pending = null;
      finish(true, { id, name: msg.author, photo: msg.photo || '' });
      return;
    }
    emitSoon();
  });

  // Hits can pour in: coalesce broadcasts (fast enough for the damage numbers).
  let pending = null;
  function emitSoon() {
    if (pending) return;
    pending = setTimeout(() => { pending = null; onChange?.(); }, 150);
  }

  function leaderboard(limit = 5) {
    return [...scores.values()].sort((x, y) => y.points - x.points || y.damage - x.damage).slice(0, limit)
      .map(({ name, photo, points, damage, kills }) => ({ name, photo, points, damage, kills }));
  }

  function state() {
    const top = [...game.fighters.values()].sort((a, b) => b.dmg - a.dmg).slice(0, 3).map(({ name, photo, dmg }) => ({ name, photo, dmg }));
    const s = game.boss ? stage() : 0;
    const ar = lang?.get() === 'ar' && game.boss?.ar;
    return {
      lang: lang?.get() === 'ar' ? 'ar' : 'en',
      phase: game.phase,
      level: game.level,
      serverNow: now(),
      boss: game.boss && { name: ar ? game.boss.ar.name : game.boss.name, emoji: game.boss.emoji, color: game.boss.color },
      hp: game.hp,
      maxHp: game.maxHp,
      stage: s,
      weak: game.boss ? (ar ? game.boss.ar.words[s] : game.boss.words[s]) : '',
      startedAt: game.startedAt,
      endsAt: game.endsAt,
      phaseEndsAt: game.phaseEndsAt,
      fightSeconds: settings.fightSeconds,
      hits: game.hits,
      top,
      fighters: game.fighters.size,
      result: game.result,
      leaderboard: leaderboard(5),
      players: scores.size,
      recentChatters: recentFighters(),
      settings,
    };
  }

  return {
    state,
    running: () => game.phase !== 'idle',
    start() {
      if (game.phase !== 'idle') return;
      game.level = 0;
      spawn();
    },
    /** Skip ahead: end the fight now (the boss escapes), or go straight to the next boss. */
    next() {
      if (game.phase === 'intro') fight();
      else if (game.phase === 'fight' || game.phase === 'overtime') finish(false);
      else if (game.phase !== 'idle') spawn();
    },
    stop() {
      clearTimeout(timer);
      clearTimeout(pending);
      pending = null;
      game.phase = 'idle';
      game.boss = null;
      game.result = null;
      game.hits = [];
      onChange?.();
    },
    resetScores() {
      scores.clear();
      save();
      onChange?.();
    },
    updateSettings(patch) {
      settings = clampSettings({ ...settings, ...patch });
      save();
      onChange?.();
      return settings;
    },
    /** For the test players: the weak spot word right now. */
    weakWord: () => (game.boss && (game.phase === 'fight' || game.phase === 'overtime') ? (lang?.get() === 'ar' && game.boss.ar ? game.boss.ar.words : game.boss.words)[stage()] : null),
  };
}
