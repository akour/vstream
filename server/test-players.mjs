/**
 * Simulated chatters for rehearsing a game without a live audience. They post
 * through the normal chat hub, like real viewers.
 *  - Trivia: each answers every question once, at a random moment, right about half the time.
 *  - Paint Clash: each joins with an emoji and chats (boosts) every few seconds.
 */
const NAMES = ['Nova', 'Pixel', 'Mango', 'Zed', 'Luna', 'Kiwi', 'Echo', 'Blaze', 'Juno', 'Rook', 'Sora', 'Taco', 'Vex', 'Yuki', 'Orbit', 'Fable', 'Goose', 'Hex', 'Ivy', 'Quill'];
const EMOJIS = ['🔥', '🐱', '🍕', '🚀', '😎', '🌈', '👻', '🐢', '⚡', '🍩', '🎮', '🦖', '🍉', '💎', '🐧', '🌵', '🎃', '🦁', '🍄', '🐳'];
const nameOf = (i) => `${NAMES[i % NAMES.length]}${i >= NAMES.length ? Math.floor(i / NAMES.length) + 1 : ''}`;

export function createTestPlayers({ chat, trivia, paint, cards }) {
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

  // Paint Clash: a chat loop per player while a round is on.
  let paintLoop = null;
  function onPaintChange() {
    const playing = paint?.state().phase === 'playing';
    if (playing && count && !paintLoop) {
      paintLoop = setInterval(() => {
        if (paint.state().phase !== 'playing') return;
        for (let i = 0; i < count; i++) {
          if (Math.random() < 0.12) later(Math.random() * 1000, () => say(i, Math.random() < 0.5 ? EMOJIS[i % EMOJIS.length] : 'go go go'));
        }
      }, 1000);
    } else if ((!playing || !count) && paintLoop) {
      clearInterval(paintLoop);
      paintLoop = null;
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

  return {
    onTriviaChange,
    onPaintChange,
    onCardsChange,
    setCount(n) {
      count = Math.max(0, Math.min(200, Math.round(+n) || 0));
      if (!count) {
        for (const t of timers) clearTimeout(t);
        timers.clear();
      }
      onPaintChange();
      onCardsChange();
      return count;
    },
    count: () => count,
  };
}
