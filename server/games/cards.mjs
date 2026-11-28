import { readJson, writeJson } from '../storage.mjs';
import { foldArabic } from './arabic.mjs';

/**
 * Fan Cards: a card machine on stream that prints a trading card of each
 * viewer, with their profile picture, name, a random rarity, title and stats.
 *
 *  - A viewer's first message this stream gets them a card, automatically.
 *  - After that, typing "card" (or "!card") prints a new one, once per cooldown.
 *  - One card at a time; the rest wait in line (shown on screen). Long lines
 *    print faster. Nothing depends on timing, so the stream delay doesn't matter.
 */

const FILE = 'cards.json';

export const RARITIES = [
  { id: 'common', label: 'COMMON', weight: 52, color: '#9aa4b2', min: 10 },
  { id: 'uncommon', label: 'UNCOMMON', weight: 26, color: '#4ade80', min: 25 },
  { id: 'rare', label: 'RARE', weight: 13, color: '#38bdf8', min: 40 },
  { id: 'epic', label: 'EPIC', weight: 6.5, color: '#c084fc', min: 55 },
  { id: 'legendary', label: 'LEGENDARY', weight: 2.2, color: '#fbbf24', min: 70 },
  { id: 'mythic', label: 'MYTHIC', weight: 0.3, color: '#ff4d6d', min: 99 },
];

const TITLES = [
  'Professional Lurker', 'Chat Goblin', 'Main Character', 'Side Quest Enjoyer', 'Final Boss', 'Certified Weeb',
  'Plot Armor Holder', 'Speedrunner', 'Emote Spammer', 'Night Owl', 'Hype Merchant', 'Filler Episode Survivor',
  'Isekai Candidate', 'Unpaid Chat Mod', 'Snack Goblin', 'Vibe Curator', 'Loot Goblin', 'Ramen Connoisseur',
  'Lag Survivor', 'First Try Legend', 'Sus Detective', 'Tea Spiller', 'Meme Lord', 'Clip Farmer', 'Power Napper',
  'Hidden Boss', 'Comeback Kid', 'Lucky Charm', 'Galaxy Brain', 'Pixel Pirate', 'Touch Grass Champion',
  'Chaos Agent', 'Peace Keeper', 'Caffeine Powered', 'Opening Song Skipper', 'Training Arc Veteran',
  'Rival Energy', 'Tsundere (Probably)', 'Mysterious Transfer Student', 'Gacha Addict', 'Button Masher', 'Backseat Gamer',
];
/** The same spirit in Arabic: gaming, anime and chat culture. */
const TITLES_AR = [
  'متابع صامت', 'غول الشات', 'الشخصية الرئيسية', 'عاشق المهمات الجانبية', 'الزعيم الأخير', 'أوتاكو معتمد',
  'صاحب درع الحبكة', 'سبيد رنر', 'ملك الإيموجي', 'بومة الليل', 'تاجر الحماس', 'ناجٍ من حلقات الحشو',
  'مرشح للإيسيكاي', 'مشرف بدون راتب', 'غول السناكات', 'خبير الأجواء', 'صياد الغنائم', 'خبير الرامن',
  'ناجٍ من اللاغ', 'أسطورة المحاولة الأولى', 'محقق الشبهات', 'ناقل الأخبار', 'سيد الميمز', 'صانع الكليبات',
  'بطل القيلولة', 'الزعيم المخفي', 'ملك العودة', 'تميمة الحظ', 'العقل المجري', 'قرصان البكسل',
  'عميل الفوضى', 'حارس السلام', 'يعمل بالقهوة', 'متخطي أغنية البداية', 'محارب مراحل التدريب', 'طاقة المنافس',
  'تسونديري (غالبًا)', 'الطالب المنتقل الغامض', 'مدمن الغاتشا', 'ضاغط الأزرار', 'لاعب المقعد الخلفي', 'ملك الشاهي',
];
const STATS = ['AURA', 'LUCK', 'HYPE'];

export const DEFAULT_SETTINGS = {
  cooldownMinutes: 5, // how often one viewer can ask for another card ("card")
  printSeconds: 7, // how long each card is on screen
};
function clampSettings(s) {
  const num = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d);
  return {
    cooldownMinutes: num(s.cooldownMinutes, 0, 600, DEFAULT_SETTINGS.cooldownMinutes),
    printSeconds: num(s.printSeconds, 4, 30, DEFAULT_SETTINGS.printSeconds),
  };
}

function rollRarity(rand) {
  const total = RARITIES.reduce((a, r) => a + r.weight, 0);
  let x = rand() * total;
  for (const r of RARITIES) if ((x -= r.weight) < 0) return r;
  return RARITIES[0];
}

export function makeCard({ no, name, authorId, photo, role }, rand = Math.random, lang = 'en') {
  const r = rollRarity(rand);
  const stats = Object.fromEntries(STATS.map((k) => [k, r.id === 'mythic' ? 99 : Math.min(99, r.min + Math.floor(rand() * (100 - r.min)))]));
  return {
    no,
    name,
    authorId,
    photo: photo || '',
    role: role || '', // host / mod / member: a special frame
    rarity: r.id,
    title: (lang === 'ar' ? TITLES_AR : TITLES)[Math.floor(rand() * (lang === 'ar' ? TITLES_AR : TITLES).length)],
    stats,
    at: Date.now(),
  };
}

export const WANTS_CARD = /^\s*!?\s*(?:card|cards|new card|my card)\s*[!?.]*\s*$/i;
/** "card" in Arabic chat: كرت، كارت، بطاقة (my / new), any spelling. */
const WANTS_CARD_AR = /^\s*!?\s*(?:كرت|كارت|بطاقه|كرتي|كارتي|بطاقتي|كرت جديد|كارت جديد|بطاقه جديده)\s*[!?؟.]*\s*$/;
export const wantsCard = (text) => WANTS_CARD.test(text) || WANTS_CARD_AR.test(foldArabic(text));
const RANK = Object.fromEntries(RARITIES.map((r, i) => [r.id, i]));

export async function createCards({ chat, lang, onChange, now = Date.now }) {
  const saved = await readJson(FILE, {});
  let settings = clampSettings({ ...DEFAULT_SETTINGS, ...saved.settings });
  let running = !!saved.running;
  let count = saved.count || 0;
  /** This stream's cards (newest last; capped). */
  let collection = Array.isArray(saved.collection) ? saved.collection : [];
  /** authorId -> last card time */
  const lastCard = new Map(Object.entries(saved.lastCard || {}));
  const queue = [];
  let current = null; // { card, startedAt, endsAt }
  let timer = null;

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => writeJson(FILE, { settings, running, count, collection: collection.slice(-300), lastCard: Object.fromEntries(lastCard) })
      .catch((e) => console.error('Saving cards failed', e)), 300);
  }

  function printNext() {
    clearTimeout(timer);
    const next = queue.shift();
    if (!next) {
      current = null;
      onChange?.();
      return;
    }
    count += 1;
    const card = makeCard({ ...next, no: count }, Math.random, lang?.get());
    collection.push(card);
    if (collection.length > 300) collection = collection.slice(-300);
    // A long line prints faster (never under 3.5 s a card).
    const ms = Math.max(3500, settings.printSeconds * 1000 * (queue.length >= 5 ? 0.6 : 1));
    const t = now();
    current = { card, startedAt: t, endsAt: t + ms };
    save();
    timer = setTimeout(printNext, ms);
    onChange?.();
  }

  function request({ authorId, name, photo, role }) {
    if (queue.some((q) => q.authorId === authorId) || current?.card.authorId === authorId && now() < current.endsAt) return false;
    queue.push({ authorId, name, photo, role });
    lastCard.set(authorId, now());
    if (queue.length > 100) queue.shift();
    if (!current) printNext();
    else onChange?.();
    return true;
  }

  chat.subscribe((msg) => {
    if (!running) return;
    const had = lastCard.get(msg.authorId);
    const first = had === undefined;
    const asked = wantsCard(msg.text) && now() - had >= settings.cooldownMinutes * 60_000;
    if (first || asked) request({ authorId: msg.authorId, name: msg.author, photo: msg.photo, role: msg.role });
  });

  function best(limit = 5) {
    return [...collection].sort((a, b) => RANK[b.rarity] - RANK[a.rarity] || b.no - a.no).slice(0, limit);
  }

  function state() {
    return {
      lang: lang?.get() === 'ar' ? 'ar' : 'en',
      running,
      serverNow: now(),
      current,
      queue: queue.slice(0, 6).map((q) => q.name),
      waiting: queue.length,
      recent: collection.slice(-8).reverse().filter((c) => c.no !== current?.card.no),
      best: best(5),
      count,
      viewers: lastCard.size,
      settings,
    };
  }

  // Resume printing after a backend restart.
  return {
    state,
    start() {
      running = true;
      save();
      onChange?.();
    },
    stop() {
      running = false;
      clearTimeout(timer);
      queue.length = 0;
      current = null;
      save();
      onChange?.();
    },
    /** New stream: forget who already has a card and start numbering from 1. */
    reset() {
      collection = [];
      lastCard.clear();
      count = 0;
      queue.length = 0;
      clearTimeout(timer);
      current = null;
      save();
      onChange?.();
    },
    /** For the studio: print a card for this name now (e.g. to show viewers how it works). */
    printFor(name) {
      return request({ authorId: `manual-${name}-${now()}`, name, photo: '' });
    },
    updateSettings(patch) {
      settings = clampSettings({ ...settings, ...patch });
      save();
      onChange?.();
      return settings;
    },
  };
}
