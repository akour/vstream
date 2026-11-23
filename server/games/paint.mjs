import { readJson, writeJson } from '../storage.mjs';

/**
 * Paint Clash: every chatter is a ball that paints the tiles it rolls over.
 * The most painted area when the round ends wins.
 *
 *  - Join: send any message (an emoji in it becomes your ball's face).
 *  - Boost: every later message speeds your ball up and widens its brush for a
 *    moment (with a short cooldown, so spamming doesn't win by itself).
 *  - Bots keep the arena busy when the chat is quiet and make room as viewers join.
 *  - Nothing depends on precise timing, so the stream delay doesn't matter.
 *
 * The simulation runs here (authoritative); the studio draws it. Frames go out
 * at 30 Hz: ball positions + the tiles that changed since the last frame.
 */

export const COLS = 24;
export const ROWS = 36;
const TICK_MS = 1000 / 30;
const RADIUS = 0.85; // tiles
const SPEED = 6.5; // tiles per second
const BOOST_SPEED = 12;
const BRUSH = 1.25;
const BOOST_BRUSH = 2.4;
const BOOST_MS = 2500;
const MAX_BALLS = 48;
const FILE = 'paint.json';

const COLORS = ['#ff4d6d', '#ffb703', '#3a86ff', '#06d6a0', '#c77dff', '#fb5607', '#00bbf9', '#f15bb5', '#9ef01a', '#ffd60a',
  '#ef476f', '#4cc9f0', '#80ed99', '#ff9f1c', '#b5179e', '#2ec4b6', '#e63946', '#a2d2ff', '#ffafcc', '#caffbf',
  '#f72585', '#4895ef', '#fcbf49', '#43aa8b'];
const BOT_FACES = ['🤖', '👾', '🐙', '🦊', '🐸', '🐼', '🦄', '🐝'];
const BOT_NAMES = ['Bot Bloop', 'Bot Zip', 'Bot Mops', 'Bot Fizz', 'Bot Pogo', 'Bot Wobble', 'Bot Dot', 'Bot Pip'];

export const DEFAULT_SETTINGS = {
  roundSeconds: 90,
  resultsSeconds: 10,
  autoNext: true, // start the next round by itself
  bots: 6, // keep at least this many balls in the arena (bots fill up)
  boostCooldownSeconds: 3,
};

function clampSettings(s) {
  const num = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);
  return {
    roundSeconds: num(s.roundSeconds, 20, 600, DEFAULT_SETTINGS.roundSeconds),
    resultsSeconds: num(s.resultsSeconds, 3, 60, DEFAULT_SETTINGS.resultsSeconds),
    autoNext: s.autoNext === undefined ? DEFAULT_SETTINGS.autoNext : !!s.autoNext,
    bots: num(s.bots, 0, 20, DEFAULT_SETTINGS.bots),
    boostCooldownSeconds: num(s.boostCooldownSeconds, 0, 30, DEFAULT_SETTINGS.boostCooldownSeconds),
  };
}

// One emoji: a flag (two regional indicators), a keycap, or a pictograph with its modifiers/joins.
const EMOJI = /(?:\p{Regional_Indicator}{2})|(?:[#*0-9]️?⃣)|(?:\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?(?:‍\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)*)/u;
export const firstEmoji = (text) => String(text).match(EMOJI)?.[0] ?? '';

export async function createPaint({ chat, onChange, onFrame, now = Date.now }) {
  const saved = await readJson(FILE, {});
  let settings = clampSettings({ ...DEFAULT_SETTINGS, ...saved.settings });
  /** Per-stream leaderboard: authorId -> { name, emoji, wins, paint (sum of %), rounds, best } */
  const scores = new Map(Object.entries(saved.scores || {}));

  /** Everyone who joined this session (stays between rounds): authorId -> player */
  const players = new Map();
  let nextSlot = 1;
  const grid = new Uint8Array(COLS * ROWS); // 0 = unpainted, else player slot
  let changed = new Set();
  let balls = []; // { slot, x, y, vx, vy, boostUntil }
  let timer = null;
  let phaseTimer = null;

  const game = { phase: 'idle', round: 0, endsAt: 0, result: null };

  // ---- persistence ----
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => writeJson(FILE, { settings, scores: Object.fromEntries(scores) }).catch((e) => console.error('Saving paint failed', e)), 300);
  }

  // ---- players ----
  function player(id, name, emoji, bot = false) {
    let p = players.get(id);
    if (!p) {
      if (players.size >= 250) return null;
      const slot = nextSlot++;
      p = { id, slot, name, emoji: emoji || '', color: COLORS[(slot - 1) % COLORS.length], bot, lastBoost: 0, lastSeen: now() };
      players.set(id, p);
    }
    return p;
  }
  const bySlot = (slot) => { for (const p of players.values()) if (p.slot === slot) return p; return null; };

  function spawn(p) {
    if (balls.some((b) => b.slot === p.slot) || balls.length >= MAX_BALLS) return;
    const a = Math.random() * Math.PI * 2;
    balls.push({ slot: p.slot, x: 1 + Math.random() * (COLS - 2), y: 1 + Math.random() * (ROWS - 2), vx: Math.cos(a), vy: Math.sin(a), boostUntil: 0 });
  }

  /** Bots fill the arena up to settings.bots balls; they leave as viewers join. */
  function balanceBots() {
    const humans = balls.filter((b) => !bySlot(b.slot)?.bot).length;
    const want = Math.max(0, settings.bots - humans);
    let have = balls.filter((b) => bySlot(b.slot)?.bot);
    while (have.length > want) {
      const b = have.pop();
      balls = balls.filter((x) => x !== b);
    }
    for (let i = 0; have.length < want && i < BOT_NAMES.length; i++) {
      const p = player(`bot-${i}`, BOT_NAMES[i], BOT_FACES[i], true);
      if (balls.some((b) => b.slot === p.slot)) continue;
      spawn(p);
      have = balls.filter((b) => bySlot(b.slot)?.bot);
    }
  }

  // ---- simulation ----
  function paintAround(b, brush) {
    const r2 = brush * brush;
    for (let ty = Math.max(0, Math.floor(b.y - brush)); ty <= Math.min(ROWS - 1, Math.floor(b.y + brush)); ty++) {
      for (let tx = Math.max(0, Math.floor(b.x - brush)); tx <= Math.min(COLS - 1, Math.floor(b.x + brush)); tx++) {
        const dx = tx + 0.5 - b.x, dy = ty + 0.5 - b.y;
        if (dx * dx + dy * dy > r2) continue;
        const i = ty * COLS + tx;
        if (grid[i] !== b.slot) { grid[i] = b.slot; changed.add(i); }
      }
    }
  }

  function step(dt) {
    const t = now();
    for (const b of balls) {
      // A little wander so balls don't lock into the same path.
      const wob = (Math.random() - 0.5) * 0.08;
      const c = Math.cos(wob), s = Math.sin(wob);
      [b.vx, b.vy] = [b.vx * c - b.vy * s, b.vx * s + b.vy * c];
      const speed = t < b.boostUntil ? BOOST_SPEED : SPEED;
      b.x += b.vx * speed * dt;
      b.y += b.vy * speed * dt;
      if (b.x < RADIUS) { b.x = RADIUS; b.vx = Math.abs(b.vx); }
      if (b.x > COLS - RADIUS) { b.x = COLS - RADIUS; b.vx = -Math.abs(b.vx); }
      if (b.y < RADIUS) { b.y = RADIUS; b.vy = Math.abs(b.vy); }
      if (b.y > ROWS - RADIUS) { b.y = ROWS - RADIUS; b.vy = -Math.abs(b.vy); }
    }
    // Balls bump off each other.
    for (let i = 0; i < balls.length; i++) {
      for (let j = i + 1; j < balls.length; j++) {
        const a = balls[i], b = balls[j];
        const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy, min = RADIUS * 2;
        if (d2 >= min * min || d2 === 0) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, push = (min - d) / 2;
        a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
        const va = a.vx * nx + a.vy * ny, vb = b.vx * nx + b.vy * ny;
        if (va - vb <= 0) continue;
        a.vx += (vb - va) * nx; a.vy += (vb - va) * ny;
        b.vx += (va - vb) * nx; b.vy += (va - vb) * ny;
        for (const x of [a, b]) { const m = Math.hypot(x.vx, x.vy) || 1; x.vx /= m; x.vy /= m; }
      }
    }
    for (const b of balls) paintAround(b, t < b.boostUntil ? BOOST_BRUSH : BRUSH);
  }

  function frame() {
    const t = now();
    const d = [];
    for (const i of changed) d.push(i, grid[i]);
    changed = new Set();
    return {
      type: 'pf',
      t,
      b: balls.map((b) => [b.slot, +b.x.toFixed(3), +b.y.toFixed(3), t < b.boostUntil ? 1 : 0]),
      d,
    };
  }

  function counts() {
    const c = new Map();
    for (const v of grid) if (v) c.set(v, (c.get(v) || 0) + 1);
    return c;
  }
  function ranking(limit = 5) {
    const total = grid.length;
    return [...counts()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([slot, n]) => {
      const p = bySlot(slot);
      return { slot, name: p?.name ?? '?', emoji: p?.emoji ?? '', color: p?.color ?? '#888', bot: !!p?.bot, pct: Math.round((n / total) * 1000) / 10 };
    });
  }

  // ---- rounds ----
  let lastTick = 0;
  function startTicking() {
    clearInterval(timer);
    lastTick = now();
    timer = setInterval(() => {
      const t = now();
      const dt = Math.min(0.1, (t - lastTick) / 1000);
      lastTick = t;
      if (game.phase === 'playing') step(dt);
      onFrame?.(frame());
    }, TICK_MS);
  }

  function startRound() {
    clearTimeout(phaseTimer);
    grid.fill(0);
    changed = new Set();
    game.round += 1;
    game.result = null;
    // Everyone seen in the last few rounds gets a ball; bots fill up the rest.
    balls = [];
    for (const p of players.values()) if (!p.bot && game.round - (p.lastRound ?? game.round) <= 2) spawn(p);
    balanceBots();
    game.phase = 'playing';
    game.endsAt = now() + settings.roundSeconds * 1000;
    phaseTimer = setTimeout(endRound, settings.roundSeconds * 1000);
    if (!timer) startTicking();
    onChange?.({ fullGrid: true });
  }

  function endRound() {
    clearTimeout(phaseTimer);
    const total = grid.length;
    const c = counts();
    const top = ranking(5);
    const winner = top[0] ?? null;
    for (const b of balls) {
      const p = bySlot(b.slot);
      if (!p || p.bot) continue;
      const pct = Math.round(((c.get(p.slot) || 0) / total) * 1000) / 10;
      const s = scores.get(p.id) ?? { name: p.name, emoji: p.emoji, wins: 0, paint: 0, rounds: 0, best: 0 };
      Object.assign(s, { name: p.name, emoji: p.emoji || s.emoji });
      s.rounds++;
      s.paint = Math.round((s.paint + pct) * 10) / 10;
      s.best = Math.max(s.best, pct);
      if (winner && winner.slot === p.slot) s.wins++;
      scores.set(p.id, s);
    }
    game.result = { winner, ranking: top, players: balls.filter((b) => !bySlot(b.slot)?.bot).length };
    game.phase = 'results';
    game.endsAt = now() + settings.resultsSeconds * 1000;
    save();
    if (settings.autoNext) phaseTimer = setTimeout(startRound, settings.resultsSeconds * 1000);
    onChange?.();
  }

  // ---- chat ----
  chat.subscribe((msg) => {
    if (game.phase !== 'playing' && game.phase !== 'results') return;
    const emoji = firstEmoji(msg.text);
    const known = players.has(msg.authorId);
    const p = player(msg.authorId, msg.author, emoji);
    if (!p) return;
    p.name = msg.author;
    if (emoji) p.emoji = emoji;
    p.lastRound = game.round;
    p.lastSeen = now();
    if (game.phase !== 'playing') { if (!known) onChange?.(); return; } // joins the next round
    const ball = balls.find((b) => b.slot === p.slot);
    if (!ball) {
      spawn(p);
      balanceBots();
      onChange?.();
      return;
    }
    // Boost (with a cooldown).
    const t = now();
    if (t - p.lastBoost >= settings.boostCooldownSeconds * 1000) {
      p.lastBoost = t;
      ball.boostUntil = t + BOOST_MS;
    }
  });

  // ---- public ----
  function leaderboard(limit = 10) {
    return [...scores.values()]
      .sort((a, b) => b.wins - a.wins || b.paint - a.paint)
      .slice(0, limit)
      .map(({ name, emoji, wins, paint, rounds, best }) => ({ name, emoji, wins, paint, rounds, best }));
  }

  function state() {
    const inArena = new Set(balls.map((b) => b.slot));
    return {
      phase: game.phase,
      round: game.round,
      serverNow: now(),
      endsAt: game.endsAt,
      cols: COLS,
      rows: ROWS,
      players: [...players.values()].filter((p) => inArena.has(p.slot) || p.slot && game.result?.ranking.some((r) => r.slot === p.slot))
        .map(({ slot, name, emoji, color, bot }) => ({ slot, name, emoji, color, bot })),
      ranking: game.phase === 'playing' ? ranking(3) : [],
      result: game.result,
      leaderboard: leaderboard(5),
      settings,
      humans: balls.filter((b) => !bySlot(b.slot)?.bot).length,
      joined: [...players.values()].filter((p) => !p.bot).length,
    };
  }

  return {
    state,
    grid: () => Array.from(grid),
    fullLeaderboard: () => leaderboard(20),
    start() {
      if (game.phase === 'playing') return;
      startRound();
    },
    /** Playing: end the round now. Otherwise: start the next one. */
    next() {
      if (game.phase === 'playing') endRound();
      else startRound();
    },
    stop() {
      clearTimeout(phaseTimer);
      clearInterval(timer);
      timer = null;
      balls = [];
      game.phase = 'idle';
      game.result = null;
      game.round = 0;
      onChange?.();
    },
    resetScores() {
      scores.clear();
      save();
      onChange?.();
    },
    updateSettings(patch) {
      settings = clampSettings({ ...settings, ...patch });
      if (game.phase === 'playing') balanceBots();
      save();
      onChange?.();
      return settings;
    },
  };
}
