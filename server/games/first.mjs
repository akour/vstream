import { readJson, writeJson } from '../storage.mjs';
import { PACKS, PACKS_AR, QUESTIONS } from './first-questions.mjs';
import { foldArabic } from './arabic.mjs';

/**
 * "Which Came First?": two things side by side (Sharks vs Dinosaurs), chat votes
 * 1 or 2 (or A/B, or the name), a live bar swings with the votes, then the
 * reveal with the dates, points for the right voters and a leaderboard.
 *
 * Rounds can be long (5 minutes suits long streams where viewers drop in).
 * Viewers see the stream a few seconds late, so votes count until the round's
 * end plus the stream delay, judged by when they were sent. A viewer can change
 * their vote; the last one counts.
 */

const FILE = 'first.json';
const GRACE_MS = 2500;

export const DEFAULT_SETTINGS = {
  roundSeconds: 300,
  delaySeconds: 15,
  revealSeconds: 12,
  leaderboardSeconds: 10,
  packs: [], // [] = all packs
  points: 100,
  streakBonus: 25, // per correct answer in a row (after the first), capped at 4×
};

function clampSettings(s) {
  const num = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);
  return {
    roundSeconds: num(s.roundSeconds, 30, 600, DEFAULT_SETTINGS.roundSeconds),
    delaySeconds: num(s.delaySeconds, 0, 60, DEFAULT_SETTINGS.delaySeconds),
    revealSeconds: num(s.revealSeconds, 4, 60, DEFAULT_SETTINGS.revealSeconds),
    leaderboardSeconds: num(s.leaderboardSeconds, 0, 60, DEFAULT_SETTINGS.leaderboardSeconds),
    packs: Array.isArray(s.packs) ? s.packs.filter((p) => p in PACKS) : [],
    points: num(s.points, 0, 10_000, DEFAULT_SETTINGS.points),
    streakBonus: num(s.streakBonus, 0, 1000, DEFAULT_SETTINGS.streakBonus),
  };
}

const norm = (t) => foldArabic(t).toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * '1'/'a'/first name → 'a', '2'/'b'/second name → 'b', anything else → null.
 * Arabic too: "١", "الاول", "واحد", "يمين" (the first one sits on the right when the
 * overlay is in Arabic) → 'a'; "٢", "الثاني", "اثنين", "يسار" → 'b'; either name in either language.
 */
export function readVote(text, q) {
  const t = norm(text);
  if (!t) return null;
  if (/^(1|a|one|first|left|ا|اول|الاول|الاولي|واحد|يمين|اليمين)$/.test(t)) return 'a';
  if (/^(2|b|two|second|right|ب|ثاني|الثاني|الثانيه|تاني|اثنين|اتنين|يسار|اليسار|شمال)$/.test(t)) return 'b';
  const names = (side) => [q[side].name, q.ar?.[side]?.name].filter(Boolean).map(norm);
  const has = (side) => names(side).some((n) => t === n || (n.length > 3 && t.includes(n)));
  const hasA = has('a'), hasB = has('b');
  if (hasA && !hasB) return 'a';
  if (hasB && !hasA) return 'b';
  return null;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function createFirst({ chat, lang, onChange, now = Date.now }) {
  const saved = await readJson(FILE, {});
  let settings = clampSettings({ ...DEFAULT_SETTINGS, ...saved.settings });
  /** authorId -> { name, photo, points, correct, played, streak, best } */
  const scores = new Map(Object.entries(saved.scores || {}));
  let deck = [];
  let timer = null;

  const game = {
    phase: 'idle', // idle | question | reveal | leaderboard
    round: 0,
    q: null,
    openedAt: 0,
    closesAt: 0, // end of the round on screen (studio clock)
    acceptUntil: 0, // last valid send time (closesAt + stream delay)
    phaseEndsAt: 0,
    votes: new Map(), // authorId -> { side, name, photo, at }
    recent: [], // newest voters, for the faces popping in
    result: null,
  };

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => writeJson(FILE, { settings, scores: Object.fromEntries(scores) }).catch((e) => console.error('Saving first failed', e)), 500);
  }

  function next() {
    if (!deck.length) deck = shuffle(QUESTIONS.filter((q) => !settings.packs.length || settings.packs.includes(q.pack)));
    if (!deck.length) deck = shuffle([...QUESTIONS]);
    return deck.pop();
  }

  function schedule(ms, fn) {
    clearTimeout(timer);
    timer = setTimeout(fn, Math.max(0, ms));
  }

  function openRound() {
    const t = now();
    game.phase = 'question';
    game.round += 1;
    game.q = next();
    game.openedAt = t;
    game.closesAt = t + settings.roundSeconds * 1000;
    game.acceptUntil = game.closesAt + settings.delaySeconds * 1000;
    game.phaseEndsAt = game.acceptUntil + GRACE_MS;
    game.votes = new Map();
    game.recent = [];
    game.result = null;
    schedule(game.phaseEndsAt - t, reveal);
    onChange?.();
  }

  function reveal() {
    const right = game.q.first;
    const winners = [];
    for (const [id, v] of game.votes) {
      const s = scores.get(id) ?? { name: v.name, photo: v.photo, points: 0, correct: 0, played: 0, streak: 0, best: 0 };
      s.name = v.name;
      s.photo = v.photo || s.photo;
      s.played += 1;
      if (v.side === right) {
        s.streak += 1;
        s.best = Math.max(s.best, s.streak);
        s.correct += 1;
        const gained = settings.points + settings.streakBonus * Math.min(4, s.streak - 1);
        s.points += gained;
        winners.push({ name: v.name, photo: v.photo, gained, streak: s.streak });
      } else s.streak = 0;
      scores.set(id, s);
    }
    const count = tally();
    game.result = { first: right, winners: winners.slice(0, 12), winnerCount: winners.length, ...count };
    game.phase = 'reveal';
    game.phaseEndsAt = now() + settings.revealSeconds * 1000;
    save();
    schedule(settings.revealSeconds * 1000, () => {
      if (settings.leaderboardSeconds > 0) {
        game.phase = 'leaderboard';
        game.phaseEndsAt = now() + settings.leaderboardSeconds * 1000;
        schedule(settings.leaderboardSeconds * 1000, openRound);
        onChange?.();
      } else openRound();
    });
    onChange?.();
  }

  function tally() {
    let a = 0, b = 0;
    for (const v of game.votes.values()) v.side === 'a' ? a++ : b++;
    return { a, b };
  }

  chat.subscribe((msg) => {
    if (game.phase !== 'question') return;
    const side = readVote(msg.text, game.q);
    if (!side) return;
    if (msg.at < game.openedAt || msg.at > game.acceptUntil) return;
    const prev = game.votes.get(msg.authorId);
    game.votes.set(msg.authorId, { side, name: msg.author, photo: msg.photo || '', at: msg.at });
    if (prev?.side !== side) {
      game.recent = [{ name: msg.author, photo: msg.photo || '', side }, ...game.recent.filter((r) => r.name !== msg.author)].slice(0, 10);
    }
    emitSoon();
  });

  // Votes can pour in: coalesce broadcasts.
  let pending = null;
  function emitSoon() {
    if (pending) return;
    pending = setTimeout(() => { pending = null; onChange?.(); }, 250);
  }

  function leaderboard(limit = 5) {
    return [...scores.values()].sort((x, y) => y.points - x.points || y.correct - x.correct).slice(0, limit)
      .map(({ name, photo, points, correct, best }) => ({ name, photo, points, correct, best }));
  }

  /** What the overlay and studio see. The answer stays hidden until the reveal. */
  function state() {
    const q = game.q;
    const showAnswer = game.phase === 'reveal' || game.phase === 'leaderboard';
    const ar = lang?.get() === 'ar';
    const side = (k) => (ar && q.ar ? { ...q[k], ...q.ar[k] } : q[k]); // Arabic name and date, same emoji
    return {
      lang: ar ? 'ar' : 'en',
      phase: game.phase,
      round: game.round,
      serverNow: now(),
      closesAt: game.closesAt,
      acceptUntil: game.acceptUntil,
      phaseEndsAt: game.phaseEndsAt,
      roundSeconds: settings.roundSeconds,
      question: q && {
        a: { name: side('a').name, emoji: q.a.emoji, ...(showAnswer ? { when: side('a').when } : {}) },
        b: { name: side('b').name, emoji: q.b.emoji, ...(showAnswer ? { when: side('b').when } : {}) },
        pack: (ar ? PACKS_AR : PACKS)[q.pack],
        ...(showAnswer ? { first: q.first, fact: ar && q.ar ? q.ar.fact : q.fact } : {}),
      },
      votes: tally(),
      voters: game.votes.size,
      recent: game.recent,
      result: game.result,
      leaderboard: leaderboard(5),
      players: scores.size,
      settings,
      packs: PACKS,
    };
  }

  return {
    state,
    start() {
      if (game.phase !== 'idle') return;
      game.round = 0;
      openRound();
    },
    /** Skip to the reveal now (or to the next round from the reveal/leaderboard). */
    next() {
      if (game.phase === 'question') reveal();
      else if (game.phase !== 'idle') openRound();
    },
    stop() {
      clearTimeout(timer);
      game.phase = 'idle';
      game.q = null;
      game.result = null;
      onChange?.();
    },
    resetScores() {
      scores.clear();
      save();
      onChange?.();
    },
    updateSettings(patch) {
      settings = clampSettings({ ...settings, ...patch });
      deck = [];
      save();
      onChange?.();
      return settings;
    },
    /** For the test players: the right side of the open question. */
    currentFirst: () => (game.phase === 'question' ? game.q.first : null),
  };
}
