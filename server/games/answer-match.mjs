/**
 * Works out which option (0–3) a chat message means, the way people actually
 * answer in live chat:
 *   - a letter:            "A", "b)", "!c", "answer d", "it's B", "option c"
 *   - the answer text:     "madeira", "Madeira!!", "madiera" (small typos)
 *   - part of the answer:  "ronaldo" for "Cristiano Ronaldo" — only if it
 *                          points to a single option
 *   - letter + text:       "B Madeira", "b - madeira"; if they disagree the
 *                          text wins ("a madeira" — "a" is often just the article)
 * Anything else (chatter) returns null and doesn't use up the viewer's answer.
 *
 * Arabic works the same way: the letters أ ب ج د ("ا", "الجواب ب", "جججج"), the
 * answer text with or without diacritics, hamza or "ال" ("قاهره" for "القاهرة"),
 * and Latin letters still count too.
 */
import { AR_LETTERS, dropArticle, foldArabic } from './arabic.mjs';

const LETTERS = ['a', 'b', 'c', 'd'];
const STOP = new Set(['s', 'the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'at', 'to', 'is', 'it', 'its', 'i', 'think', 'my', 'answer', 'option', 'choice', 'guess', 'final', 'pretty', 'sure', 'maybe', 'probably', 'definitely', 'this', 'that', 'one', 'be', 'by', 'for', 'with', 'was', 'are', 'de', 'la', 'el', 'le',
  // Arabic (folded: no hamza, ه for ة)
  'في', 'من', 'على', 'عن', 'الي', 'او', 'و', 'هو', 'هي', 'ان', 'انه', 'انها', 'هذا', 'هذه', 'الجواب', 'جواب', 'جوابي', 'الاجابه', 'اجابه', 'اجابتي', 'اعتقد', 'اظن', 'يمكن', 'ربما', 'اكيد', 'متاكد', 'اكيده', 'الخيار', 'خيار']);

/** Lowercase, strip accents/emoji/punctuation, collapse spaces. */
export function normalize(s) {
  return foldArabic(s)
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const tokens = (s) => normalize(s).split(' ').filter(Boolean);
const meaningful = (toks) => toks.filter((t) => !STOP.has(t)).map(dropArticle);

/** Edit distance counting a swap of two neighbouring letters as one typo ("madiera"). */
function distance(a, b, cap = 3) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowBest = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowBest = Math.min(rowBest, d[i][j]);
    }
    if (rowBest > cap) return cap + 1;
  }
  return d[a.length][b.length];
}

/** Do two words match, allowing a typo in longer words (never for numbers). */
function wordMatch(a, b) {
  if (a === b) return true;
  if (/\d/.test(a) || /\d/.test(b)) return false; // 1440 ≠ 1340
  const len = Math.max(a.length, b.length);
  if (len < 5) return false;
  return distance(a, b, 2) <= (len >= 8 ? 2 : 1);
}

/** How well the message text points at one option: 0..1. */
function textScore(msgToks, option) {
  const optNorm = normalize(option);
  const msgNorm = msgToks.join(' ');
  if (!msgNorm || !optNorm) return 0;
  if (msgNorm === optNorm) return 1;
  // Whole option written inside the message ("i think its madeira island")
  if (optNorm.length >= 2 && ` ${msgNorm} `.includes(` ${optNorm} `)) return 0.95;
  const optToks = tokens(option);
  const optMeaning = meaningful(optToks).length ? meaningful(optToks) : optToks;
  const msgMeaning = meaningful(msgToks);
  if (!msgMeaning.length) return 0;
  // Word overlap with typo tolerance: how many of the message's meaningful
  // words belong to this option, and how much of the option they cover.
  let hits = 0;
  const covered = new Set();
  for (const m of msgMeaning) {
    const i = optMeaning.findIndex((o, k) => !covered.has(k) && wordMatch(m, o));
    if (i >= 0) {
      hits++;
      covered.add(i);
    }
  }
  if (!hits) {
    // Whole answer typed without spaces or with one typo ("madiera", "newyork")
    const glued = msgMeaning.join('');
    const optGlued = optMeaning.join('');
    if (optGlued.length >= 5 && !/\d/.test(optGlued) && distance(glued, optGlued, 2) <= (optGlued.length >= 8 ? 2 : 1)) return 0.9;
    return 0;
  }
  const precision = hits / msgMeaning.length; // message is about this option
  const coverage = hits / optMeaning.length; // how much of the option they wrote
  return Math.min(0.9, 0.55 * precision + 0.35 * coverage + 0.1);
}

/**
 * @returns {{ choice: number, how: 'letter'|'text'|'letter+text' } | null}
 */
export function matchAnswer(text, options) {
  const toks = tokens(text);
  if (!toks.length || toks.length > 12) return null; // long messages are chat, not answers
  // A letter typed again and again for emphasis: "bbb", "CCCC", "ببب".
  if (toks.length === 1 && /^([abcd])\1{1,7}$/.test(toks[0])) return { choice: LETTERS.indexOf(toks[0][0]), how: 'letter' };
  if (toks.length === 1 && /^([ابجد])\1{1,7}$/.test(toks[0])) return { choice: AR_LETTERS.indexOf(toks[0][0]), how: 'letter' };

  // Letter: alone, or after a lead-in ("answer b", "its c"), optionally followed by text.
  let letter = -1;
  let rest = toks;
  const lead = ['answer', 'option', 'choice', 'its', 'it', 's', 'is', 'i', 'think', 'guess', 'final', 'my', 'the', 'thats', 'that', 'go', 'with',
    'الجواب', 'جواب', 'جوابي', 'الاجابه', 'اجابه', 'اجابتي', 'اعتقد', 'اظن', 'هو', 'هي', 'الخيار', 'خيار', 'حرف', 'رقم'];
  let k = 0;
  while (k < toks.length - 1 && lead.includes(toks[k])) k++;
  const li = LETTERS.includes(toks[k]) ? LETTERS.indexOf(toks[k]) : AR_LETTERS.indexOf(toks[k]);
  if (li >= 0) {
    letter = li;
    rest = toks.slice(k + 1);
  }
  if (letter >= 0 && !rest.length) return { choice: letter, how: 'letter' };

  // Text: the best option must be a clear, unambiguous winner.
  const scores = options.map((o) => textScore(rest.length ? rest : toks, o));
  const ranked = scores.map((s, i) => [s, i]).sort((x, y) => y[0] - x[0]);
  const [best, bestI] = ranked[0];
  const second = ranked[1]?.[0] ?? 0;
  const clear = best >= 0.6 && best - second >= 0.2;

  if (letter >= 0) {
    if (clear) return { choice: bestI, how: bestI === letter ? 'letter+text' : 'text' };
    // Letter plus words that don't identify an option ("b for sure", "c!!! easy")
    return rest.length <= 3 ? { choice: letter, how: 'letter' } : null;
  }
  if (clear) return { choice: bestI, how: 'text' };

  // Also try the whole message, in case "a"/"i" were part of the answer itself.
  return null;
}
