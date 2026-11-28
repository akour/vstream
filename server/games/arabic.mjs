/**
 * Arabic as people type it in live chat: with or without diacritics and tatweel,
 * any hamza seat (أ إ آ ا), ة or ه at the end, ى or ي, and Arabic-Indic digits.
 * foldArabic() maps all of those to one spelling, so matching never depends on
 * how carefully someone typed. Latin text passes through unchanged.
 */
const MARKS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g; // harakat, Quranic marks, tatweel
const DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

export function foldArabic(s) {
  return String(s ?? '')
    .normalize('NFKD') // أ → ا + hamza mark, ؤ → و + mark, ئ → ي + mark (the marks go below)
    .replace(MARKS, '')
    .replace(/[ٱأإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩۰-۹]/g, (d) => DIGITS[d]);
}

/** The Arabic option letters, in the usual order for multiple choice (أ ب ج د), folded. */
export const AR_LETTERS = ['ا', 'ب', 'ج', 'د'];
/** As shown on screen. */
export const AR_LETTERS_SHOWN = ['أ', 'ب', 'ج', 'د'];

/** Drops the article "ال" from a folded word ("القاهره" → "قاهره"), so it can be typed either way. */
export const dropArticle = (w) => (w.length > 4 && w.startsWith('ال') ? w.slice(2) : w);
