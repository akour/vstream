/**
 * Simulated chatters for rehearsing a game without a live audience. They post
 * through the normal chat hub, like real viewers.
 *  - Trivia: each answers every question once, at a random moment, right about half the time.
 *  - Which Came First?: each votes once (some change their mind), right about 60% of the time.
 *  - Fan Cards: each says hi now and then, and sometimes asks for another card.
 *  - Boss Raid: each attacks every 2–6 seconds, using the weak spot word about a quarter of the time.
 */
const NAMES = ['Nova', 'Pixel', 'Mango', 'Zed', 'Luna', 'Kiwi', 'Echo', 'Blaze', 'Juno', 'Rook', 'Sora', 'Taco', 'Vex', 'Yuki', 'Orbit', 'Fable', 'Goose', 'Hex', 'Ivy', 'Quill'];
const EMOJIS = ['🔥', '🐱', '🍕', '🚀', '😎', '🌈', '👻', '🐢', '⚡', '🍩', '🎮', '🦖', '🍉', '💎', '🐧', '🌵', '🎃', '🦁', '🍄', '🐳'];
const nameOf = (i) => `${NAMES[i % NAMES.length]}${i >= NAMES.length ? Math.floor(i / NAMES.length) + 1 : ''}`;

export function createTestPlayers({ chat, trivia, cards, first, boss }) {
  let count = 0;
  let lastRound = -1;
  const timers = new Set();
  const later = (ms, fn) => {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
  };
  const say = (i, text) => chat.publish({ author: nameOf(i), authorId: `test-${nameOf(i)}`, text, source: 'test' });

  function onTriviaChange() {
    const s = trivia.publicState();
    if (s.phase !== 'question' || s.round === lastRound || !count) return;
    lastRound = s.round;
    const correct = trivia.currentCorrect();
    const windowMs = (s.closesAt - s.serverNow) + trivia.studioState().settings.delaySeconds * 1000;
    for (let i = 0; i < count; i++) {
      if (Math.random() < 0.15) continue; // some players skip a question
      const choice = Math.random() < 0.5 ? correct : Math.floor(Math.random() * 4);
      later(800 + Math.random() * Math.max(1000, windowMs - 1500), () => say(i, 'ABCD'[choice]));
    }
  }

  let lastFirstRound = -1;
  function onFirstChange() {
    const s = first?.state();
    if (!s || s.phase !== 'question' || s.round === lastFirstRound || !count) return;
    lastFirstRound = s.round;
    const right = first.currentFirst();
    const windowMs = Math.min(60_000, s.closesAt - s.serverNow); // vote within the first minute
    for (let i = 0; i < count; i++) {
      const side = Math.random() < 0.6 ? right : right === 'a' ? 'b' : 'a';
      later(1000 + Math.random() * Math.max(1000, windowMs - 2000), () => say(i, side === 'a' ? (Math.random() < 0.7 ? '1' : s.question.a.name) : (Math.random() < 0.7 ? '2' : s.question.b.name)));
    }
  }

  // Fan Cards: test players say hi now and then, and sometimes ask for another card.
  let cardsLoop = null;
  function onCardsChange() {
    const on = cards?.state().running && count > 0;
    if (on && !cardsLoop) {
      cardsLoop = setInterval(() => {
        for (let i = 0; i < count; i++) if (Math.random() < 0.03) say(i, Math.random() < 0.4 ? 'card' : ['hi!', 'yo', 'love this', 'gm', EMOJIS[i % EMOJIS.length]][Math.floor(Math.random() * 5)]);
      }, 1000);
    } else if (!on && cardsLoop) {
      clearInterval(cardsLoop);
      cardsLoop = null;
    }
  }

  // Boss Raid: a steady stream of attacks while a boss is up.
  let bossLoop = null;
  const LINES = ['attack!', 'hit it', 'go go go', 'take that', 'pow', '⚔️', 'get it', 'again!', 'hyaa', 'boom'];
  function onBossChange() {
    const on = !!boss?.weakWord() && count > 0;
    if (on && !bossLoop) {
      bossLoop = setInterval(() => {
        const word = boss.weakWord();
        if (!word) return;
        for (let i = 0; i < count; i++) if (Math.random() < 0.25) say(i, Math.random() < 0.25 ? word.toLowerCase() : LINES[Math.floor(Math.random() * LINES.length)]);
      }, 1000);
    } else if (!on && bossLoop) {
      clearInterval(bossLoop);
      bossLoop = null;
    }
  }

  return {
    onTriviaChange,
    onBossChange,
    onCardsChange,
    onFirstChange,
    setCount(n) {
      count = Math.max(0, Math.min(200, Math.round(+n) || 0));
      if (!count) {
        for (const t of timers) clearTimeout(t);
        timers.clear();
      }
      onCardsChange();
      onBossChange();
      return count;
    },
    count: () => count,
  };
}
