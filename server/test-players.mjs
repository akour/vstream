/**
 * Simulated chatters for rehearsing without a live audience. They post through
 * the normal chat hub like real viewers, but only inside vStream: nothing goes
 * to YouTube or TikTok.
 *
 * Each one has a personality, so rehearsals look like a real chat:
 *   ace (fast, usually right) · casual · guesser (fast, often wrong) ·
 *   late (answers after the clock, to test the stream-delay grace) ·
 *   chatty (talks, answers in words: "its B i think") · lurker (rarely talks)
 * Chat comes in waves (busy, then quiet), answers come in many spellings
 * ("b", "B!", "bbb", typos of the answer), and between games some chat a little
 * and now and then ask "!games".
 */
const NAMES = ['Nova', 'Pixel', 'Mango', 'Zed', 'Luna', 'Kiwi', 'Echo', 'Blaze', 'Juno', 'Rook', 'Sora', 'Taco', 'Vex', 'Yuki', 'Orbit', 'Fable', 'Goose', 'Hex', 'Ivy', 'Quill'];
const NAMES_AR = ['نورة', 'فهد', 'ليان', 'سلمان', 'ريم', 'يوسف', 'دانة', 'خالد', 'مها', 'عمر', 'جود', 'ناصر', 'لمى', 'زياد', 'هيا', 'راكان', 'سارة', 'بدر', 'غلا', 'تركي'];
const EMOJIS = ['🔥', '🐱', '🍕', '🚀', '😎', '🌈', '👻', '🐢', '⚡', '🍩', '🎮', '🦖', '🍉', '💎', '🐧', '🌵', '🎃', '🦁', '🍄', '🐳'];
const nameOf = (i, lang = 'en') => { const list = lang === 'ar' ? NAMES_AR : NAMES; return `${list[i % list.length]}${i >= list.length ? Math.floor(i / list.length) + 1 : ''}`; };

export const KINDS = {
  ace: { right: 0.85, speed: 0.35, skip: 0.05, late: 0, talk: 0.4, words: 0.15 },
  casual: { right: 0.55, speed: 0.6, skip: 0.15, late: 0.03, talk: 0.5, words: 0.25 },
  guesser: { right: 0.3, speed: 0.2, skip: 0.05, late: 0, talk: 0.3, words: 0.05 },
  late: { right: 0.5, speed: 0.9, skip: 0.1, late: 0.45, talk: 0.3, words: 0.2 },
  chatty: { right: 0.5, speed: 0.6, skip: 0.1, late: 0.05, talk: 1.6, words: 0.6 },
  lurker: { right: 0.55, speed: 0.7, skip: 0.5, late: 0.05, talk: 0.08, words: 0.1 },
};
const ORDER = ['ace', 'casual', 'chatty', 'guesser', 'casual', 'late', 'lurker', 'casual', 'chatty', 'ace'];
export const kindOf = (i) => ORDER[i % ORDER.length];

const pick = (a) => a[Math.floor(Math.random() * a.length)];
/** What test viewers say, in the games' language. */
const TALK = {
  en: {
    chatter: ['hi!', 'yo', 'gm', 'love this', 'lol', 'this is hard', 'let’s gooo', 'hello from the couch', 'first time here', 'gg', 'no way', 'haha', 'ok ok', 'who is winning?', 'brb', 'back'],
    right: ['ez', 'knew it', 'yesss', 'called it', '😎'],
    wrong: ['nooo', 'what', 'robbed', 'i was so close', '😭', 'next one'],
    thinking: ['hmm', 'this one is tricky', 'i hope', 'no idea tbh'],
    attack: ['attack!', 'hit it', 'go go go', 'take that', 'pow', '⚔️', 'get it', 'again!', 'hyaa', 'boom'],
    games: '!games', card: 'card', one: ['1', '1', '1!', 'one'], two: ['2', '2', '2!', 'two'],
  },
  ar: {
    chatter: ['هلا', 'السلام عليكم', 'يا هلا والله', '😂😂', 'صعبة', 'يلا', 'كفو', 'الله الله', 'مين فايز؟', 'برجع', 'رجعت', 'حلو البث', 'أول مرة هنا', 'ههههه', 'أوكي أوكي', 'مستحيل'],
    right: ['سهلة', 'كنت عارف', 'كفو', '😎', 'يس!'],
    wrong: ['لا!', 'ظلم', 'كنت قريب', '😭', 'الجاية لي'],
    thinking: ['همم', 'صعبة هذي', 'إن شاء الله صح', 'ما أدري والله'],
    attack: ['هجوم!', 'اضرب', 'يلا يلا', 'خذ هذي', '⚔️', 'مرة ثانية', 'بوم', 'هيا'],
    games: '!العاب', card: 'كرت', one: ['1', '١', '1!', 'الأول'], two: ['2', '٢', '2!', 'الثاني'],
  },
};

/** One small typo: swap two neighbouring letters (like real fast typing). */
export function typo(word) {
  if (word.length < 5) return word;
  const i = 1 + Math.floor(Math.random() * (word.length - 3));
  return word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2);
}

/** How a viewer of this kind writes answer `idx` (0–3) for these options. */
export function spellAnswer(idx, answers, kind, lang = 'en') {
  const k = KINDS[kind] || KINDS.casual;
  const t = answers?.[idx];
  if (lang === 'ar') {
    const L = ['أ', 'ب', 'ج', 'د'][idx];
    const bare = idx === 0 ? 'ا' : L; // many type alif without the hamza
    if (Math.random() < k.words && t && t.length < 30) return pick([t, typo(t), `اعتقد ${t}`, `${L} ${t}`, `الجواب ${t}`]);
    // Some Arabic viewers still answer with Latin letters.
    return pick([L, L, bare, `${L}!`, `${L}${L}${L}`, `الجواب ${L}`, `اعتقد ${L}`, 'ABCD'[idx]]);
  }
  const L = 'ABCD'[idx];
  if (Math.random() < k.words && t && t.length < 30) {
    return pick([t, t.toLowerCase(), typo(t.toLowerCase()), `its ${L} i think`, `${L.toLowerCase()} ${t.toLowerCase()}`]);
  }
  return pick([L, L, L.toLowerCase(), `${L}!`, `${L.toLowerCase()}${L.toLowerCase()}${L.toLowerCase()}`, `!${L.toLowerCase()}`]);
}

export function createTestPlayers({ chat, trivia, cards, first, boss, lang }) {
  const lg = () => (lang?.get() === 'ar' ? 'ar' : 'en');
  const T = () => TALK[lg()];
  let count = 0;
  let lastRound = -1;
  let mood = 1; // 0.3 (quiet) … 1.7 (busy), drifts every 20 s
  const timers = new Set();
  const later = (ms, fn) => {
    const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
    timers.add(t);
  };
  const say = (i, text) => { const n = nameOf(i, lg()); chat.publish({ author: n, authorId: `test-${n}`, text, source: 'test' }); };
  const kind = (i) => KINDS[kindOf(i)];

  function onTriviaChange() {
    const s = trivia.publicState();
    if (s.phase === 'reveal' && s.result && s.round === lastRound) {
      // a few react to the answer
      for (let i = 0; i < count; i++) if (Math.random() < 0.12 * kind(i).talk * mood) later(500 + Math.random() * 3000, () => say(i, pick(Math.random() < 0.5 ? T().right : T().wrong)));
      lastRound = -lastRound - 1; // react once
      return;
    }
    if (s.phase !== 'question' || s.round === lastRound || !count) return;
    lastRound = s.round;
    const correct = trivia.currentCorrect();
    const windowMs = (s.closesAt - s.serverNow) + trivia.studioState().settings.delaySeconds * 1000;
    for (let i = 0; i < count; i++) {
      const k = kind(i);
      if (Math.random() < k.skip) continue;
      const choice = Math.random() < k.right ? correct : Math.floor(Math.random() * 4);
      const late = Math.random() < k.late;
      const at = late ? windowMs + 500 + Math.random() * 3500 : 800 + Math.random() * k.speed * Math.max(1000, windowMs - 1500);
      later(at, () => say(i, spellAnswer(choice, s.question?.answers, kindOf(i), lg())));
      if (k.talk > 1 && Math.random() < 0.4) later(at + 1500, () => say(i, pick(T().thinking)));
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
      const k = kind(i);
      if (Math.random() < k.skip) continue;
      const side = Math.random() < Math.min(0.9, k.right + 0.1) ? right : right === 'a' ? 'b' : 'a';
      const name = side === 'a' ? s.question.a.name : s.question.b.name;
      const text = Math.random() < k.words ? pick([name, name.toLowerCase(), typo(name.toLowerCase())]) : pick(side === 'a' ? T().one : T().two);
      later(1000 + Math.random() * k.speed * Math.max(1000, windowMs - 2000), () => say(i, text));
    }
  }

  // Background chatter: waves of activity; between games a few say hi and some ask "!games".
  // Fan Cards: some ask for another card. Boss Raid: attacks, a quarter with the weak spot word.
  let loop = null;
  let tick = 0;
  function step() {
    if (++tick % 20 === 0) mood = Math.max(0.3, Math.min(1.7, mood + (Math.random() - 0.5) * 0.8));
    const word = boss?.weakWord();
    const cardsOn = cards?.state().running;
    for (let i = 0; i < count; i++) {
      const k = kind(i);
      if (word) {
        if (Math.random() < 0.25 * Math.min(1.3, k.talk + 0.6) * mood) say(i, Math.random() < 0.25 ? (Math.random() < 0.3 ? typo(word.toLowerCase()) : word.toLowerCase()) : pick(T().attack));
        continue;
      }
      if (cardsOn && Math.random() < 0.012 * mood) { say(i, T().card); continue; }
      if (Math.random() < 0.004 * k.talk * mood) say(i, Math.random() < 0.12 ? T().games : Math.random() < 0.3 ? EMOJIS[i % EMOJIS.length] : pick(T().chatter));
    }
  }
  function ensureLoop() {
    if (count && !loop) loop = setInterval(step, 1000);
    else if (!count && loop) { clearInterval(loop); loop = null; }
  }

  return {
    onTriviaChange,
    onBossChange: () => {},
    onCardsChange: () => {},
    onFirstChange,
    setCount(n) {
      count = Math.max(0, Math.min(200, Math.round(+n) || 0));
      if (!count) {
        for (const t of timers) clearTimeout(t);
        timers.clear();
      }
      ensureLoop();
      return count;
    },
    count: () => count,
  };
}
