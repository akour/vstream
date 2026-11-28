import { readJson, writeJson } from '../storage.mjs';

/**
 * The language the chat games speak: what viewers see on stream (overlays, fan
 * cards, the host bot) and what the games understand in chat. English by
 * default; Arabic switches the questions, bosses, cards and texts, and the
 * overlays turn right-to-left. The studio itself stays in English.
 */
export const LANGS = ['en', 'ar'];
const FILE = 'game-language.json';

export async function createGameLanguage({ onChange } = {}) {
  const saved = await readJson(FILE, {});
  let lang = LANGS.includes(saved.lang) ? saved.lang : 'en';
  const listeners = new Set();
  return {
    get: () => lang,
    async set(v) {
      if (!LANGS.includes(v)) throw new Error('Unknown game language.');
      if (v === lang) return lang;
      lang = v;
      await writeJson(FILE, { lang });
      for (const fn of listeners) { try { fn(lang); } catch (e) { console.error('game language listener', e); } }
      onChange?.(lang);
      return lang;
    },
    /** Called after the language changes (games drop queued content, overlays re-render). */
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

/** A plain getter for code that only reads the language (tests pass a constant). */
export const fixedLang = (lang = 'en') => ({ get: () => lang, set: async () => lang, subscribe: () => () => {} });
