/**
 * Open Trivia Database client (https://opentdb.com — free, no API key).
 * - Uses a session token so questions don't repeat within a stream.
 * - Respects the API's limit of one request per 5 seconds.
 * - Falls back to a small built-in set when the network is unavailable.
 */

const API = 'https://opentdb.com';
const MIN_GAP_MS = 5200;

const FALLBACK = [
  { question: 'Which planet is known as the Red Planet?', correct: 'Mars', incorrect: ['Venus', 'Jupiter', 'Mercury'], category: 'Science & Nature', difficulty: 'easy' },
  { question: 'How many sides does a hexagon have?', correct: '6', incorrect: ['5', '7', '8'], category: 'Mathematics', difficulty: 'easy' },
  { question: 'What is the largest ocean on Earth?', correct: 'Pacific Ocean', incorrect: ['Atlantic Ocean', 'Indian Ocean', 'Arctic Ocean'], category: 'Geography', difficulty: 'easy' },
  { question: 'Which element has the chemical symbol "O"?', correct: 'Oxygen', incorrect: ['Gold', 'Osmium', 'Oganesson'], category: 'Science & Nature', difficulty: 'easy' },
  { question: 'In which country is the city of Petra?', correct: 'Jordan', incorrect: ['Egypt', 'Lebanon', 'Syria'], category: 'Geography', difficulty: 'medium' },
  { question: 'Who painted the Mona Lisa?', correct: 'Leonardo da Vinci', incorrect: ['Michelangelo', 'Raphael', 'Vincent van Gogh'], category: 'Art', difficulty: 'easy' },
  { question: 'What is the fastest land animal?', correct: 'Cheetah', incorrect: ['Lion', 'Pronghorn', 'Greyhound'], category: 'Animals', difficulty: 'easy' },
  { question: 'How many minutes are in a full day?', correct: '1440', incorrect: ['1240', '1340', '1540'], category: 'Mathematics', difficulty: 'medium' },
  { question: 'Which gas do plants absorb from the air?', correct: 'Carbon dioxide', incorrect: ['Oxygen', 'Nitrogen', 'Helium'], category: 'Science & Nature', difficulty: 'easy' },
  { question: 'What is the capital of Japan?', correct: 'Tokyo', incorrect: ['Kyoto', 'Osaka', 'Seoul'], category: 'Geography', difficulty: 'easy' },
];

const dec = (s) => {
  try { return decodeURIComponent(s); } catch { return s; }
};

export function createOpenTdb({ fetchImpl = fetch } = {}) {
  let token = '';
  let lastRequest = 0;
  let categories = null;
  let fallbackIndex = 0;

  async function get(path) {
    const wait = lastRequest + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequest = Date.now();
    const res = await fetchImpl(API + path, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Open Trivia DB returned ${res.status}`);
    return res.json();
  }

  async function ensureToken() {
    if (token) return token;
    const data = await get('/api_token.php?command=request');
    token = data.token || '';
    return token;
  }

  /** Returns up to `amount` normalized questions; never throws (falls back offline). */
  async function fetchQuestions({ amount = 10, category = 0, difficulty = '' } = {}) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await ensureToken();
        const q = new URLSearchParams({ amount: String(amount), type: 'multiple', encode: 'url3986' });
        if (token) q.set('token', token);
        if (category) q.set('category', String(category));
        if (difficulty) q.set('difficulty', difficulty);
        const data = await get(`/api.php?${q}`);
        switch (data.response_code) {
          case 0:
            return data.results.map((r) => ({
              question: dec(r.question),
              correct: dec(r.correct_answer),
              incorrect: r.incorrect_answers.map(dec),
              category: dec(r.category),
              difficulty: r.difficulty,
              source: 'opentdb',
            }));
          case 1: // not enough questions for this filter
            if (amount > 1) { amount = Math.max(1, Math.floor(amount / 2)); continue; }
            throw new Error('No questions match this category/difficulty.');
          case 3: // token not found
            token = '';
            continue;
          case 4: // every question for this filter was used this session: reset
            await get(`/api_token.php?command=reset&token=${token}`);
            continue;
          case 5: // rate limited
            continue;
          default:
            throw new Error(`Open Trivia DB error ${data.response_code}`);
        }
      } catch (e) {
        if (attempt === 2) console.warn('Open Trivia DB unavailable, using built-in questions:', e.message);
      }
    }
    const out = [];
    for (let i = 0; i < Math.min(amount, FALLBACK.length); i++) out.push({ ...FALLBACK[fallbackIndex++ % FALLBACK.length], source: 'builtin' });
    return out;
  }

  async function listCategories() {
    if (categories) return categories;
    try {
      const data = await get('/api_category.php');
      categories = data.trivia_categories.map((c) => ({ id: c.id, name: c.name }));
    } catch {
      return [];
    }
    return categories;
  }

  return { fetchQuestions, listCategories, resetSession: () => { token = ''; } };
}
