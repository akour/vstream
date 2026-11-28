import { useSyncExternalStore } from 'react';
import { onCardsState, type CardsState } from './cards';
import { setHighlight } from './highlight';

/** Live game state + chat feed from the backend (/ws/events?role=studio). */

export interface TriviaSettings {
  questionSeconds: number;
  delaySeconds: number;
  revealSeconds: number;
  leaderboardSeconds: number;
  rounds: number;
  category: number;
  difficulty: '' | 'easy' | 'medium' | 'hard';
  basePoints: number;
  speedBonus: number;
  waitForAnswer: boolean;
  lastCallSeconds: number;
}
export interface LeaderRow { name: string; points: number; correct: number; answered: number; streak: number }
export type GameLang = 'en' | 'ar';
export interface TriviaState {
  /** The games' language (all games share it). */
  lang?: GameLang;
  phase: 'idle' | 'loading' | 'question' | 'checking' | 'waiting' | 'reveal' | 'leaderboard' | 'finished';
  round: number;
  rounds: number;
  serverNow: number;
  closesAt: number;
  phaseEndsAt: number;
  lastCall: boolean;
  question: { text: string; category: string; difficulty: string; answers: string[] } | null;
  answered: number;
  result: { correct: number; counts: number[]; total: number; correctCount: number; winners: { name: string; points: number }[] } | null;
  settings: TriviaSettings;
  error: string;
  players: number;
  fullLeaderboard: LeaderRow[];
  testPlayers: number;
  rejected: { late: number; early: number; notAnswer: number };
  lastRejected: { round: number; late: number; early: number; notAnswer: number } | null;
}
export interface YoutubeStatus {
  configured: boolean;
  connected: boolean;
  needsReauth: boolean;
  broadcast: { phase: 'idle' | 'waiting-feed' | 'creating' | 'live' | 'ending' | 'ended' | 'error'; id: string; title: string; error: string; watchUrl: string };
  channelTitle: string;
  deckCredentialsAvailable: boolean;
  chat: { state: 'off' | 'connecting' | 'live' | 'reconnecting' | 'ended' | 'error'; error: string; title: string; videoId: string; messages: number };
}
export interface StatsSummary {
  startedAt: number;
  endedAt: number | null;
  seconds: number;
  destination: string;
  videoId: string;
  title: string;
  viewers: number | null;
  peak: number | null;
  avgViewers: number | null;
  likes: number | null;
  views: number | null;
  subscribers: number | null;
  subsGained: number | null;
  messages: number;
  chatters: number;
  chatPerMin: number;
  cards: number;
  health: { status: string; issues: { severity: string; reason: string; description: string }[]; at: number } | null;
  fps: number | null;
  kbps: number | null;
  restarts: number;
  curve?: number[];
}
export interface StatsSample { t: number; v: number | null; l: number | null; c: number; f: number | null; b: number | null }
export interface StatsState {
  live: boolean;
  summary: StatsSummary | null;
  samples: StatsSample[];
  views: { t: number; n: number }[];
  history: StatsSummary[];
  sampleMs: number;
  quotaPaused: boolean;
}
export interface ChatMsg { id: string; author: string; authorId?: string; photo?: string; role?: '' | 'host' | 'mod' | 'member'; text: string; at: number; source: string; bot?: boolean }
export interface BotState { settings: { enabled: boolean; name: string; quietSeconds: number; tipEverySeconds: number }; log: { text: string; at: number; where: 'youtube' | 'facebook' | 'preview' }[]; canPost: boolean; postsTo: '' | 'youtube' | 'facebook' }

export interface FirstSide { name: string; emoji: string; when?: string }
export interface FirstState {
  lang?: GameLang;
  phase: 'idle' | 'question' | 'reveal' | 'leaderboard';
  round: number;
  serverNow: number;
  closesAt: number;
  phaseEndsAt: number;
  roundSeconds: number;
  question: { a: FirstSide; b: FirstSide; pack: string; first?: 'a' | 'b'; fact?: string } | null;
  votes: { a: number; b: number };
  voters: number;
  result: { first: 'a' | 'b'; winnerCount: number; a: number; b: number } | null;
  leaderboard: { name: string; photo: string; points: number; correct: number; best: number }[];
  players: number;
  settings: { roundSeconds: number; delaySeconds: number; packs: string[] };
  packs: Record<string, string>;
  testPlayers: number;
}
export interface BossState {
  lang?: GameLang;
  phase: 'idle' | 'intro' | 'fight' | 'overtime' | 'defeated' | 'escaped' | 'leaderboard';
  level: number;
  serverNow: number;
  boss: { name: string; emoji: string; color: string } | null;
  hp: number;
  maxHp: number;
  stage: number;
  weak: string;
  endsAt: number;
  phaseEndsAt: number;
  fightSeconds: number;
  top: { name: string; photo: string; dmg: number }[];
  fighters: number;
  result: { won: boolean; lastHit: { name: string } | null; mvp: { name: string; dmg: number } | null; fighters: number; hits: number; dealt: number; seconds: number } | null;
  leaderboard: { name: string; photo: string; points: number; damage: number; kills: number }[];
  players: number;
  recentChatters: number;
  settings: { fightSeconds: number; difficulty: 'easy' | 'normal' | 'hard'; delaySeconds: number };
  testPlayers: number;
}
export interface TiktokStatus {
  user: string;
  chat: { state: 'off' | 'connecting' | 'waiting' | 'live' | 'reconnecting' | 'error'; error: string; messages: number; viewers: number | null; roomId: string };
}
export interface FacebookStatus {
  configured: boolean;
  appId: string;
  connected: boolean;
  needsReauth: boolean;
  pages: { id: string; name: string }[];
  pageId: string;
  pageName: string;
  canPost: boolean;
  chat: { state: 'off' | 'finding' | 'waiting' | 'live' | 'error'; error: string; messages: number; viewers: number | null; videoId: string; hiddenNames: boolean };
}
let facebook: FacebookStatus | null = null;
let tiktok: TiktokStatus | null = null;
let bot: BotState | null = null;
let boss: BossState | null = null;
let first: FirstState | null = null;
let trivia: TriviaState | null = null;
let cards: CardsState | null = null;
let youtube: YoutubeStatus | null = null;
let chat: ChatMsg[] = [];
let stats: StatsState | null = null;
let connected = false;
let offset = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const sub = (l: () => void) => (listeners.add(l), () => listeners.delete(l));

export const useTrivia = () => useSyncExternalStore(sub, () => trivia);
export const useFirst = () => useSyncExternalStore(sub, () => first);
export const useBoss = () => useSyncExternalStore(sub, () => boss);
export const useCards = () => useSyncExternalStore(sub, () => cards);
export const useChatLog = () => useSyncExternalStore(sub, () => chat);
export const useStats = () => useSyncExternalStore(sub, () => stats);
export const useBot = () => useSyncExternalStore(sub, () => bot);
export const useTiktok = () => useSyncExternalStore(sub, () => tiktok);
export const useFacebook = () => useSyncExternalStore(sub, () => facebook);
export const useYoutube = () => useSyncExternalStore(sub, () => youtube);
export const useEventsConnected = () => useSyncExternalStore(sub, () => connected);
/** Server time now (same machine, but keeps countdowns exact). */
export const serverNow = () => Date.now() + offset;

function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/events?role=studio`);
  ws.onopen = () => {
    connected = true;
    fetch('/api/chat/recent').then((r) => r.json()).then((list: ChatMsg[]) => { chat = list.slice(-50); notify(); }).catch(() => {});
    notify();
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'cards') {
      onCardsState(msg.state);
      cards = msg.state;
    } else if (msg.type === 'first') {
      first = msg.state;
    } else if (msg.type === 'boss') {
      boss = msg.state;
    } else if (msg.type === 'trivia') {
      trivia = msg.state;
      offset = msg.state.serverNow - Date.now();
    } else if (msg.type === 'stats') {
      stats = msg.state;
    } else if (msg.type === 'bot') {
      bot = msg.state;
    } else if (msg.type === 'facebook') {
      facebook = msg.status;
    } else if (msg.type === 'tiktok') {
      tiktok = msg.status;
    } else if (msg.type === 'youtube') {
      youtube = msg.status;
    } else if (msg.type === 'highlight') {
      setHighlight(msg.h);
    } else if (msg.type === 'chat') {
      chat = [...chat.slice(-49), msg.msg];
    }
    notify();
  };
  ws.onclose = () => {
    connected = false;
    notify();
    setTimeout(connect, 1500);
  };
}
connect();

export async function gameApi(path: string, method = 'POST', body?: unknown) {
  const res = await fetch(`/api/${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}
