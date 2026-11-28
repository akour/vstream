import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.VSTREAM_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vss-ar-'));
const { foldArabic } = await import('./arabic.mjs');
const { matchAnswer } = await import('./answer-match.mjs');
const { readVote } = await import('./first.mjs');
const { QUESTIONS } = await import('./first-questions.mjs');
const { hitsWeakSpot, BOSSES } = await import('./boss.mjs');
const { wantsCard } = await import('./cards.mjs');
const { AR_QUESTIONS, AR_CATEGORIES, createArabicTrivia } = await import('./trivia-ar.mjs');
const { createTrivia } = await import('./trivia.mjs');
const { createChatHub } = await import('../chat.mjs');
const { createHostBot } = await import('../host-bot.mjs');
const { spellAnswer, KINDS } = await import('../test-players.mjs');
const { fixedLang } = await import('./lang.mjs');

test('Arabic is folded to one spelling', () => {
  assert.equal(foldArabic('أإآٱ'), 'اااا');
  assert.equal(foldArabic('مدرسة'), 'مدرسه');
  assert.equal(foldArabic('مستشفى'), 'مستشفي');
  assert.equal(foldArabic('مَرْحَبًا'), 'مرحبا');
  assert.equal(foldArabic('ســلام'), 'سلام');
  assert.equal(foldArabic('١٢٣ ۴'), '123 4');
  assert.equal(foldArabic('Hello'), 'Hello');
});

test('trivia answers in Arabic: letters, phrases, the answer text', () => {
  const opts = ['القاهرة', 'الإسكندرية', 'أسوان', 'الأقصر'];
  const cases = [['أ', 0], ['ا', 0], ['ب', 1], ['ج', 2], ['د', 3], ['ببب', 1], ['الجواب ج', 2], ['اعتقد د', 3], ['B', 1], ['القاهرة', 0], ['قاهره', 0], ['الاسكندريه', 1], ['اسوان!', 2], ['اعتقد الأقصر', 3]];
  for (const [t, want] of cases) assert.equal(matchAnswer(t, opts)?.choice, want, t);
  for (const t of ['هلا والله', 'صعبة هذي', 'ههههه']) assert.equal(matchAnswer(t, opts), null, t);
});

test('every Arabic trivia question is complete, and its answers can be told apart when typed', () => {
  const cats = new Set(AR_CATEGORIES.map((c) => c.id));
  assert.ok(AR_QUESTIONS.length >= 120, `${AR_QUESTIONS.length} questions`);
  for (const q of AR_QUESTIONS) {
    assert.ok(cats.has(q.cat), q.question);
    assert.ok(['easy', 'medium', 'hard'].includes(q.difficulty), q.question);
    assert.equal(q.incorrect.length, 3, q.question);
    const all = [q.correct, ...q.incorrect];
    assert.equal(new Set(all.map(foldArabic)).size, 4, `duplicate answers: ${q.question}`);
    all.forEach((a, i) => assert.equal(matchAnswer(a, all)?.choice, i, `"${a}" in ${q.question}`));
  }
  assert.equal(new Set(AR_QUESTIONS.map((q) => q.question)).size, AR_QUESTIONS.length, 'no question twice');
});

test('the Arabic bank does not repeat until it runs out, and filters by category', async () => {
  const bank = createArabicTrivia();
  const seen = new Set();
  for (let i = 0; i < 3; i++) for (const q of await bank.fetchQuestions({ amount: 10 })) { assert.ok(!seen.has(q.question)); seen.add(q.question); }
  const anime = await bank.fetchQuestions({ amount: 5, category: 9007 });
  assert.ok(anime.every((q) => q.category === 'أنمي'));
});

test('test viewers spell Arabic answers the games understand', () => {
  let ok = 0, n = 0;
  for (const q of AR_QUESTIONS.slice(0, 60)) {
    const all = [q.correct, ...q.incorrect];
    for (const kind of Object.keys(KINDS)) {
      for (let idx = 0; idx < 4; idx++) {
        n++;
        if (matchAnswer(spellAnswer(idx, all, kind, 'ar'), all)?.choice === idx) ok++;
      }
    }
  }
  assert.ok(ok / n > 0.97, `${ok}/${n} understood`);
});

test('Which Came First? votes in Arabic, and both names count', () => {
  const q = QUESTIONS[0]; // sharks vs dinosaurs
  for (const t of ['1', '١', 'الأول', 'الاول', 'واحد', 'أسماك القرش', 'Sharks']) assert.equal(readVote(t, q), 'a', t);
  for (const t of ['2', '٢', 'الثاني', 'اثنين', 'الديناصورات', 'dinosaurs']) assert.equal(readVote(t, q), 'b', t);
  assert.equal(readVote('مرحبا', q), null);
  assert.ok(QUESTIONS.every((x) => x.ar?.a?.name && x.ar?.b?.name && x.ar?.fact), 'every pair has Arabic');
});

test('Boss Raid: Arabic weak spot words, any spelling', () => {
  assert.ok(BOSSES.every((b) => b.ar?.name && b.ar.words.length === 3));
  assert.ok(hitsWeakSpot('النار!', 'نار'));
  assert.ok(hitsWeakSpot('بالنار يا جماعة', 'نار'));
  assert.ok(hitsWeakSpot('زهره', 'زهرة'));
  assert.ok(!hitsWeakSpot('ناري', 'نار'));
  assert.ok(hitsWeakSpot('FIRE!!', 'FIRE'));
});

test('Fan Cards: "card" in Arabic', () => {
  for (const t of ['كرت', '!كرت', 'كارت', 'بطاقة', 'بطاقتي', 'كرت جديد', 'card']) assert.ok(wantsCard(t), t);
  for (const t of ['كرت حلو مرة', 'هلا']) assert.ok(!wantsCard(t), t);
});

test('switching trivia to Arabic drops English questions waiting in line', async () => {
  let lang = 'en';
  const asked = [];
  const questions = {
    fetchQuestions: async () => { asked.push(lang); return [{ question: lang === 'ar' ? 'سؤال؟' : 'Question?', correct: lang === 'ar' ? 'نعم' : 'Yes', incorrect: ['a', 'b', 'c'], category: '', difficulty: 'easy' }]; },
    listCategories: async () => [],
  };
  const trivia = await createTrivia({ chat: createChatHub(), questions, lang: { get: () => lang } });
  await trivia.prefetch();
  lang = 'ar';
  trivia.languageChanged();
  trivia.start();
  await new Promise((r) => setTimeout(r, 20));
  const st = trivia.publicState();
  assert.equal(st.lang, 'ar');
  assert.equal(st.question?.text, 'سؤال؟');
  trivia.stop();
});

test('the host bot speaks Arabic and answers !العاب', async () => {
  const chat = createChatHub();
  const g = { trivia: { phase: 'idle' }, first: { phase: 'idle' }, boss: { phase: 'idle' }, cards: false };
  const games = { trivia: { studioState: () => g.trivia }, first: { state: () => g.first }, boss: { state: () => g.boss }, cards: { state: () => ({ running: g.cards }) } };
  let t = 1_000_000;
  const bot = createHostBot({ chat, games, lang: fixedLang('ar'), now: () => t });
  const lines = [];
  chat.subscribe((m) => m.bot && lines.push(m.text), { bots: true });
  await bot.updateSettings({ enabled: true });
  bot.tick();
  g.trivia = { phase: 'question' };
  bot.tick();
  assert.match(lines[0], /^🤖 بدأت المسابقة!/);
  t += 120_000;
  chat.publish({ author: 'V', text: '!العاب', source: 'test' });
  assert.match(lines[1], /المسابقة: جاوب/);
});
