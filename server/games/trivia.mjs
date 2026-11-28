import { readJson, writeJson } from '../storage.mjs';
import { matchAnswer } from './answer-match.mjs';

/**
 * Chat trivia.
 *
 * Timeline of one round (T0 = question shown in the studio):
 *
 *   T0 ───────── T0+Q ─────────────── T0+Q+D ── +grace ──▶ reveal
 *   │ question    │ "time's up" on      │ last answer      │ late chat
 *   │ on screen   │ the stream          │ viewers can send │ deliveries
 *
 * Viewers see everything D seconds late (stream delay), so their countdown
 * ends at T0+Q+D in real time. Answers are judged by the time they were
 * *sent* (YouTube's publishedAt), so they count if sent before T0+Q+D, even if
 * the chat feed delivers them a little later. Speed points are measured from
 * T0+D, when the viewer could first see the question.
 */

const GRACE_MS = 2500;
const FILE = 'trivia.json';

export const DEFAULT_SETTINGS = {
  questionSeconds: 20,
  delaySeconds: 15, // stream delay incl. encoding/ingest: YouTube low latency ≈ 8–15 s, normal ≈ 20–35 s
  revealSeconds: 7,
  leaderboardSeconds: 8,
  rounds: 10, // 0 = endless
  category: 0,
  difficulty: '',
  basePoints: 100,
  speedBonus: 50,
  waitForAnswer: true, // small chats: keep a question open until someone answers
  lastCallSeconds: 10, // after the first answer arrives while waiting, others get this long
};

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function clampSettings(s) {
  const num = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);
  return {
    questionSeconds: num(s.questionSeconds, 5, 120, DEFAULT_SETTINGS.questionSeconds),
    delaySeconds: num(s.delaySeconds, 0, 60, DEFAULT_SETTINGS.delaySeconds),
    revealSeconds: num(s.revealSeconds, 2, 60, DEFAULT_SETTINGS.revealSeconds),
    leaderboardSeconds: num(s.leaderboardSeconds, 0, 60, DEFAULT_SETTINGS.leaderboardSeconds),
    rounds: num(s.rounds, 0, 500, DEFAULT_SETTINGS.rounds),
    category: num(s.category, 0, 1000, 0),
    difficulty: ['easy', 'medium', 'hard'].includes(s.difficulty) ? s.difficulty : '',
    basePoints: num(s.basePoints, 0, 10_000, DEFAULT_SETTINGS.basePoints),
    speedBonus: num(s.speedBonus, 0, 10_000, DEFAULT_SETTINGS.speedBonus),
    waitForAnswer: s.waitForAnswer === undefined ? DEFAULT_SETTINGS.waitForAnswer : !!s.waitForAnswer,
    lastCallSeconds: num(s.lastCallSeconds, 3, 60, DEFAULT_SETTINGS.lastCallSeconds),
  };
}

export async function createTrivia({ chat, questions, lang, onChange, now = Date.now }) {
  const saved = await readJson(FILE, {});
  let settings = clampSettings({ ...DEFAULT_SETTINGS, ...saved.settings });
  /** Per-stream leaderboard: authorId -> { name, points, correct, answered, streak, best } */
  const scores = new Map(Object.entries(saved.scores || {}));
  let queue = [];
  let refilling = null;
  let timer = null;
  let error = '';

  const game = {
    phase: 'idle', // idle | loading | question | checking | waiting | reveal | leaderboard | finished
    round: 0,
    question: null, // { text, category, difficulty, answers[4], correct }
    openedAt: 0,
    closesAt: 0, // countdown end as shown on the stream (studio clock)
    acceptUntil: 0, // last valid send time for viewers (closesAt + delay)
    revealAt: 0,
    phaseEndsAt: 0,
    answers: new Map(), // authorId -> { choice, at, name }
    /** Answers that came in after the window; used if nobody answered in time and we wait. */
    lateAnswers: new Map(),
    lastCall: false, // the countdown is the short "last chance" after a wait
    /** Why messages didn't count this round (helps tune the stream delay). */
    rejected: { late: 0, early: 0, notAnswer: 0 },
    lastRejected: null,
    result: null, // { correct, counts[4], total, winners: [{ name, points }] }
  };

  // ---- persistence ----
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      writeJson(FILE, { settings, scores: Object.fromEntries(scores) }).catch((e) => console.error('Saving trivia failed', e));
    }, 300);
  }

  // ---- questions ----
  let queueGen = 0; // bumps when the filter or the language changes: late answers from the old fetch are dropped
  function refill() {
    if (refilling) return refilling;
    const gen = queueGen;
    const p = questions
      .fetchQuestions({ amount: 10, category: settings.category, difficulty: settings.difficulty })
      .then((qs) => { if (gen === queueGen) queue.push(...qs); })
      .finally(() => { if (refilling === p) refilling = null; });
    refilling = p;
    return p;
  }
  function dropQueue() { queueGen++; queue = []; refilling = null; }
  async function nextQuestion() {
    for (let i = 0; i < 3 && !queue.length; i++) await refill();
    const q = queue.shift();
    if (queue.length < 3) refill().catch(() => {});
    if (!q) throw new Error('Could not load a question.');
    const answers = shuffle([q.correct, ...q.incorrect.slice(0, 3)]);
    return { text: q.question, category: q.category, difficulty: q.difficulty, answers, correct: answers.indexOf(q.correct) };
  }

  // ---- phases ----
  const emit = () => onChange?.();
  function schedule(ms, fn) {
    clearTimeout(timer);
    game.phaseEndsAt = now() + ms;
    timer = setTimeout(() => {
      try { fn(); } catch (e) { console.error('trivia', e); }
    }, ms);
  }

  async function openRound() {
    clearTimeout(timer);
    game.phase = 'loading';
    game.result = null;
    emit();
    let q;
    try {
      q = await nextQuestion();
    } catch (e) {
      error = e.message;
      game.phase = 'idle';
      emit();
      return;
    }
    if (game.phase !== 'loading') return; // stopped while loading
    error = '';
    game.round += 1;
    game.question = q;
    game.answers = new Map();
    game.lateAnswers = new Map();
    game.lastCall = false;
    game.rejected = { late: 0, early: 0, notAnswer: 0 };
    const t0 = now();
    game.openedAt = t0;
    game.closesAt = t0 + settings.questionSeconds * 1000;
    game.acceptUntil = game.closesAt + settings.delaySeconds * 1000;
    game.revealAt = game.acceptUntil + GRACE_MS;
    countdown(settings.questionSeconds * 1000);
  }

  /** Open the answer window until closesAt (+ stream delay), then reveal or keep waiting. */
  function countdown(ms) {
    game.phase = 'question';
    schedule(ms, () => {
      game.phase = 'checking';
      schedule(game.revealAt - now(), revealOrWait);
      emit();
    });
    emit();
  }

  function revealOrWait() {
    if (game.answers.size || !settings.waitForAnswer) return reveal();
    // Nobody answered: keep the question up until someone does (manual "Reveal now" still skips).
    game.phase = 'waiting';
    game.phaseEndsAt = 0;
    clearTimeout(timer);
    const late = [...game.lateAnswers.entries()].sort((a, b) => a[1].at - b[1].at);
    if (late.length) {
      for (const [id, a] of late) game.answers.set(id, a);
      game.rejected.late -= late.length; // they counted after all
      return startLastCall();
    }
    emit();
  }

  /** First answer while waiting: give everyone else a short last chance, then reveal. */
  function startLastCall() {
    const ms = settings.lastCallSeconds * 1000;
    game.lastCall = true;
    game.closesAt = now() + ms;
    game.acceptUntil = game.closesAt + settings.delaySeconds * 1000;
    game.revealAt = game.acceptUntil + GRACE_MS;
    countdown(ms);
  }

  function reveal() {
    const q = game.question;
    const counts = [0, 0, 0, 0];
    const seenAt = game.openedAt + settings.delaySeconds * 1000;
    const winners = [];
    const answeredIds = new Set(game.answers.keys());
    for (const [id, a] of game.answers) {
      counts[a.choice]++;
      const s = scores.get(id) ?? { name: a.name, points: 0, correct: 0, answered: 0, streak: 0, best: 0 };
      s.name = a.name;
      s.answered++;
      if (a.choice === q.correct) {
        const t = Math.max(0, (a.at - seenAt) / 1000);
        const speed = Math.max(0, 1 - t / settings.questionSeconds);
        const pts = settings.basePoints + Math.round(settings.speedBonus * speed);
        s.points += pts;
        s.correct++;
        s.streak++;
        s.best = Math.max(s.best, s.streak);
        winners.push({ name: a.name, points: pts, at: a.at });
      } else s.streak = 0;
      scores.set(id, s);
    }
    // A missed question breaks a streak too.
    for (const [id, s] of scores) if (!answeredIds.has(id)) s.streak = 0;
    winners.sort((x, y) => x.at - y.at);
    game.result = { correct: q.correct, counts, total: game.answers.size, winners: winners.slice(0, 5).map(({ name, points }) => ({ name, points })), correctCount: winners.length };
    game.lastRejected = { round: game.round, ...game.rejected };
    game.phase = 'reveal';
    save();
    schedule(settings.revealSeconds * 1000, afterReveal);
    emit();
  }

  function afterReveal() {
    const last = settings.rounds > 0 && game.round >= settings.rounds;
    if (settings.leaderboardSeconds > 0 || last) {
      game.phase = last ? 'finished' : 'leaderboard';
      if (!last) schedule(settings.leaderboardSeconds * 1000, openRound);
      else clearTimeout(timer);
      emit();
    } else openRound();
  }

  // ---- chat answers ----
  chat.subscribe((msg) => {
    if (game.phase !== 'question' && game.phase !== 'checking' && game.phase !== 'waiting') return;
    if (game.answers.has(msg.authorId)) return; // first recognised answer counts
    const m = matchAnswer(msg.text, game.question.answers);
    if (!m) {
      game.rejected.notAnswer++;
      return;
    }
    if (msg.at < game.openedAt) { game.rejected.early++; return; } // sent before the question existed
    const answer = { choice: m.choice, at: msg.at, name: msg.author };
    if (game.phase === 'waiting') {
      game.answers.set(msg.authorId, answer);
      startLastCall();
      return;
    }
    if (msg.at > game.acceptUntil) { // after the viewer's countdown ended
      game.rejected.late++;
      if (!game.lateAnswers.has(msg.authorId)) game.lateAnswers.set(msg.authorId, answer);
      emitSoon();
      return;
    }
    game.answers.set(msg.authorId, answer);
    emitSoon();
  });
  // Answer counters update often; coalesce broadcasts.
  let pending = null;
  function emitSoon() {
    pending ??= setTimeout(() => { pending = null; emit(); }, 250);
  }

  // ---- public ----
  function leaderboard(limit = 10) {
    return [...scores.values()]
      .sort((a, b) => b.points - a.points || b.correct - a.correct)
      .slice(0, limit)
      .map(({ name, points, correct, answered, streak }) => ({ name, points, correct, answered, streak }));
  }

  /** What the on-stream overlay may show (never the answer before the reveal). */
  function publicState() {
    const showAnswer = ['reveal', 'leaderboard', 'finished'].includes(game.phase);
    return {
      lang: lang?.get() ?? 'en',
      phase: game.phase,
      round: game.round,
      rounds: settings.rounds,
      questionSeconds: settings.questionSeconds,
      serverNow: now(),
      closesAt: game.closesAt,
      phaseEndsAt: game.phaseEndsAt,
      lastCall: game.lastCall,
      lastCallSeconds: settings.lastCallSeconds,
      question: game.question && game.phase !== 'loading'
        ? { text: game.question.text, category: game.question.category, difficulty: game.question.difficulty, answers: game.question.answers }
        : null,
      answered: game.answers.size,
      result: showAnswer ? game.result : null,
      leaderboard: leaderboard(5),
    };
  }

  /** Full state for the studio's Games panel. */
  function studioState() {
    return { ...publicState(), settings, error, players: scores.size, fullLeaderboard: leaderboard(20), rejected: game.rejected, lastRejected: game.lastRejected };
  }

  return {
    publicState,
    studioState,
    start() {
      if (['question', 'checking', 'waiting', 'loading'].includes(game.phase)) return;
      if (game.phase === 'finished' || game.phase === 'idle') game.round = 0;
      openRound();
    },
    /** Skip ahead: reveal now if a question is open, otherwise next question. */
    next() {
      if (game.phase === 'question' || game.phase === 'checking' || game.phase === 'waiting') reveal();
      else if (game.phase !== 'loading') openRound();
    },
    stop() {
      clearTimeout(timer);
      game.phase = 'idle';
      game.question = null;
      game.result = null;
      game.round = 0;
      emit();
    },
    resetScores() {
      scores.clear();
      save();
      emit();
    },
    updateSettings(patch) {
      const before = settings;
      settings = clampSettings({ ...settings, ...patch });
      if (before.category !== settings.category || before.difficulty !== settings.difficulty) dropQueue(); // re-filter
      save();
      emit();
      return settings;
    },
    /** The game language changed: queued questions are in the old one, and category ids differ per language. */
    languageChanged() {
      dropQueue();
      if (settings.category) { settings = { ...settings, category: 0 }; save(); }
      refill().catch(() => {});
      emit();
    },
    /** For simulated test players only; never sent to the overlay before the reveal. */
    currentCorrect: () => game.question?.correct ?? 0,
    categories: () => questions.listCategories(),
    prefetch: () => refill().catch(() => {}),
  };
}
