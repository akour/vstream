/**
 * Chat hub: every chat source (YouTube, the studio's test chat, simulated
 * players) publishes here; games and the studio subscribe.
 *
 * Message: { id, author, authorId, photo, role, text, at, source }
 *   role = 'host' | 'mod' | 'member' (channel member) | '' from the YouTube chat badges.
 *   photo = the author's profile picture URL (YouTube only; '' otherwise).
 *   at = when the message was *sent* (YouTube's publishedAt), in ms. Games
 *   use it rather than arrival time, so chat-fetch latency never makes an
 *   on-time answer look late.
 */
export function createChatHub() {
  const subs = new Set();
  const seen = new Set();
  const recent = [];

  function publish(raw) {
    const text = String(raw.text ?? '').trim();
    if (!text) return;
    const id = String(raw.id || `${raw.source}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    if (seen.has(id)) return; // reconnects can replay messages
    seen.add(id);
    if (seen.size > 5000) seen.delete(seen.values().next().value);
    const at = Number.isFinite(raw.at) ? raw.at : Date.now();
    const msg = {
      id,
      author: String(raw.author || 'Viewer').slice(0, 60),
      authorId: String(raw.authorId || raw.author || id).slice(0, 100),
      photo: /^https:\/\/[a-z0-9.-]+\.(?:ggpht|googleusercontent)\.com\//.test(raw.photo || '') ? String(raw.photo).slice(0, 600) : '',
      role: ['host', 'mod', 'member'].includes(raw.role) ? raw.role : '', // YouTube chat badges
      text: text.slice(0, 300),
      at,
      source: raw.source || 'test',
    };
    recent.push(msg);
    if (recent.length > 100) recent.shift();
    for (const fn of subs) {
      try { fn(msg); } catch (e) { console.error('chat subscriber failed', e); }
    }
  }

  return {
    publish,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    recent: () => recent.slice(),
  };
}
