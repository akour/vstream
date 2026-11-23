/**
 * Reads a YouTube live chat the way the youtube.com chat window does (the public
 * live_chat page + its get_live_chat polling endpoint). No sign-in and no API
 * quota: the YouTube Data API allowance (10,000 units a day) is kept for creating
 * and ending broadcasts, and chat keeps working when that allowance runs out.
 *
 * This is not an official API, so youtube.mjs falls back to the official
 * StreamList reader if this one stops understanding YouTube's pages.
 */

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const HEADERS = { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', cookie: 'CONSENT=YES+1' };
const POLL_MS = 2000; // YouTube's own window waits up to 10 s; chat games want answers sooner

let seenClientVersion = '2.20261119.07.00'; // refreshed from every chat page we load

/**
 * "N watching now" and the like count of a live video, as youtube.com's watch
 * page gets them (updated_metadata). No sign-in, no API quota.
 * Returns { viewers, likes } (null where YouTube didn't say).
 */
export async function fetchLiveMetadata(videoId, fetchImpl = fetch) {
  const res = await fetchImpl('https://www.youtube.com/youtubei/v1/updated_metadata?prettyPrint=false', {
    method: 'POST',
    headers: { ...HEADERS, 'content-type': 'application/json' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: seenClientVersion, hl: 'en', gl: 'US' } }, videoId }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`YouTube metadata returned ${res.status}.`);
  return parseLiveMetadata(await res.json());
}

export function parseLiveMetadata(data) {
  let viewers = null;
  let live = false;
  for (const a of data.actions || []) {
    const r = a.updateViewershipAction?.viewCount?.videoViewCountRenderer;
    if (!r) continue;
    live = !!r.isLive;
    const n = Number(String(r.originalViewCount ?? '').replace(/\D/g, ''));
    if (r.originalViewCount != null && Number.isFinite(n)) viewers = n;
  }
  let likes = null;
  for (const m of data.frameworkUpdates?.entityBatchUpdate?.mutations || []) {
    const n = m.payload?.likeCountEntity?.likeCountIfIndifferentNumber;
    if (n != null && Number.isFinite(+n)) likes = +n;
  }
  return { viewers, likes, live };
}

/** A structural problem (YouTube changed its page): retrying the same way won't help. */
export class WebChatFormatError extends Error {}

export function parseChatPage(html) {
  const m = /(?:window\["ytInitialData"\]|var ytInitialData)\s*=\s*(\{.*?\});\s*<\/script>/s.exec(html);
  if (!m) {
    if (/consent\.youtube\.com|<form[^>]+consent/i.test(html)) throw new WebChatFormatError('YouTube asked for cookie consent.');
    throw new WebChatFormatError('YouTube chat page had no chat data.');
  }
  const data = JSON.parse(m[1]);
  const key = /"INNERTUBE_API_KEY":"([^"]+)"/.exec(html)?.[1];
  const clientVersion = /"INNERTUBE_CLIENT_VERSION":"([^"]+)"/.exec(html)?.[1];
  const r = data.contents?.liveChatRenderer;
  if (!r) {
    // A finished or chat-less broadcast shows a message instead of a chat.
    if (data.contents?.messageRenderer) return { ended: true };
    throw new WebChatFormatError('YouTube chat page had no chat.');
  }
  if (!key || !clientVersion) throw new WebChatFormatError('YouTube chat page had no client settings.');
  seenClientVersion = clientVersion;
  // "Live chat" shows every message; the default "Top chat" hides some.
  const views = r.header?.liveChatHeaderRenderer?.viewSelector?.sortFilterSubMenuRenderer?.subMenuItems || [];
  const all = views.find((v) => /live chat/i.test(v.title || '')) || views[views.length - 1];
  const continuation = all?.continuation?.reloadContinuationData?.continuation || nextContinuation(r.continuations)?.continuation;
  if (!continuation) return { ended: true };
  return { key, clientVersion, continuation };
}

function nextContinuation(list) {
  const c = list?.[0];
  return c?.invalidationContinuationData || c?.timedContinuationData || c?.reloadContinuationData || null;
}

function runsText(runs) {
  return (runs || []).map((r) => {
    if (r.text != null) return r.text;
    const e = r.emoji;
    if (!e) return '';
    return e.isCustomEmoji ? (e.shortcuts?.[0] || '') : (e.emojiId || e.shortcuts?.[0] || '');
  }).join('');
}

/** 'host' | 'mod' | 'member' | '' from the chat badges next to the name. */
export function roleOf(badges) {
  let role = '';
  for (const b of badges || []) {
    const r = b.liveChatAuthorBadgeRenderer;
    if (!r) continue;
    const icon = r.icon?.iconType;
    if (icon === 'OWNER') return 'host';
    if (icon === 'MODERATOR') role = 'mod';
    else if (!role && (r.customThumbnail || /member/i.test(r.tooltip || ''))) role = 'member';
  }
  return role;
}

/** Chat messages from one get_live_chat response's actions. */
export function messagesFrom(actions) {
  const out = [];
  for (const a of actions || []) {
    const item = (a.addChatItemAction || a.replayChatItemAction?.actions?.[0]?.addChatItemAction)?.item;
    const r = item?.liveChatTextMessageRenderer || item?.liveChatPaidMessageRenderer;
    if (!r?.id) continue;
    const text = runsText(r.message?.runs).trim();
    if (!text) continue;
    const thumbs = r.authorPhoto?.thumbnails || [];
    let photo = thumbs[thumbs.length - 1]?.url || '';
    if (photo.startsWith('//')) photo = `https:${photo}`;
    out.push({
      id: r.id,
      role: roleOf(r.authorBadges),
      text,
      author: r.authorName?.simpleText || 'viewer',
      authorId: r.authorExternalChannelId || r.authorName?.simpleText || r.id,
      photo,
      at: r.timestampUsec ? Math.floor(Number(r.timestampUsec) / 1000) : Date.now(),
    });
  }
  return out;
}

/**
 * Starts reading. Calls onMessages(list) for new messages (the backlog shown when
 * the chat opens is skipped), onLive() once connected, onEnded() when the chat is
 * over, onError(err) when it gives up (the caller decides when to retry).
 * Returns close().
 */
export function openWebChat({ videoId, onMessages, onLive, onEnded, onError, fetchImpl = fetch }) {
  let closed = false;
  let timer = null;
  const ctrl = new AbortController();
  const close = () => { closed = true; clearTimeout(timer); ctrl.abort(); };

  (async () => {
    let page;
    try {
      const res = await fetchImpl(`https://www.youtube.com/live_chat?is_popout=1&v=${encodeURIComponent(videoId)}`, { headers: HEADERS, signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15_000)]) });
      if (!res.ok) throw new Error(`YouTube chat page returned ${res.status}.`);
      page = parseChatPage(await res.text());
    } catch (e) {
      if (!closed) onError(e);
      return;
    }
    if (closed) return;
    if (page.ended) { onEnded(); return; }
    const { key, clientVersion } = page;
    let continuation = page.continuation;
    let first = true; // the reload continuation returns the recent backlog: skip it
    let failures = 0;

    const poll = async () => {
      if (closed) return;
      try {
        const res = await fetchImpl(`https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${key}&prettyPrint=false`, {
          method: 'POST',
          headers: { ...HEADERS, 'content-type': 'application/json' },
          body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion, hl: 'en', gl: 'US' } }, continuation }),
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(15_000)]),
        });
        if (!res.ok) throw new Error(`YouTube chat returned ${res.status}.`);
        const data = await res.json();
        if (closed) return;
        const lc = data.continuationContents?.liveChatContinuation;
        const next = nextContinuation(lc?.continuations);
        if (!lc || !next?.continuation) { onEnded(); return; }
        continuation = next.continuation;
        const msgs = messagesFrom(lc.actions);
        if (first) { first = false; onLive(); }
        else if (msgs.length) onMessages(msgs);
        failures = 0;
      } catch (e) {
        if (closed) return;
        if (++failures >= 3) { onError(e); return; }
      }
      timer = setTimeout(poll, POLL_MS);
    };
    poll();
  })();

  return close;
}
