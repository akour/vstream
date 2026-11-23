import assert from 'node:assert/strict';
import test from 'node:test';
import { messagesFrom, parseChatPage, roleOf, WebChatFormatError } from './youtube-chat-web.mjs';

test('reads text, emoji and author from chat actions', () => {
  const msgs = messagesFrom([
    { addChatItemAction: { item: { liveChatTextMessageRenderer: {
      id: 'a1', timestampUsec: '1700000000000000', authorExternalChannelId: 'UC1', authorName: { simpleText: '@kim' },
      authorPhoto: { thumbnails: [{ url: '//yt4.ggpht.com/x=s32-c' }, { url: 'https://yt4.ggpht.com/x=s64-c' }] },
      message: { runs: [{ text: 'B ' }, { emoji: { emojiId: '🔥', shortcuts: [':fire:'] } }, { emoji: { emojiId: 'UCx/abc', isCustomEmoji: true, shortcuts: [':yt:'] } }] },
    } } } },
    { addChatItemAction: { item: { liveChatViewerEngagementMessageRenderer: { id: 'sys' } } } },
    { markChatItemAsDeletedAction: {} },
  ]);
  assert.deepEqual(msgs, [{ id: 'a1', role: '', text: 'B 🔥:yt:', author: '@kim', authorId: 'UC1', photo: 'https://yt4.ggpht.com/x=s64-c', at: 1700000000000 }]);
});

test('picks the "Live chat" view, and notices a changed page', () => {
  const data = { contents: { liveChatRenderer: { continuations: [{ invalidationContinuationData: { continuation: 'TOP' } }],
    header: { liveChatHeaderRenderer: { viewSelector: { sortFilterSubMenuRenderer: { subMenuItems: [
      { title: 'Top chat', continuation: { reloadContinuationData: { continuation: 'TOP' } } },
      { title: 'Live chat', continuation: { reloadContinuationData: { continuation: 'ALL' } } },
    ] } } } } } } };
  const html = `"INNERTUBE_API_KEY":"k","INNERTUBE_CLIENT_VERSION":"2.1"<script>window["ytInitialData"] = ${JSON.stringify(data)};</script>`;
  assert.deepEqual(parseChatPage(html), { key: 'k', clientVersion: '2.1', continuation: 'ALL' });
  assert.throws(() => parseChatPage('<html>nothing</html>'), WebChatFormatError);
});

test('member, mod and host badges', () => {
  const badge = (r) => ({ liveChatAuthorBadgeRenderer: r });
  assert.equal(roleOf(undefined), '');
  assert.equal(roleOf([badge({ icon: { iconType: 'VERIFIED' } })]), '');
  assert.equal(roleOf([badge({ customThumbnail: { thumbnails: [] }, tooltip: 'Member (6 months)' })]), 'member');
  assert.equal(roleOf([badge({ tooltip: 'New member', customThumbnail: {} }), badge({ icon: { iconType: 'MODERATOR' } })]), 'mod');
  assert.equal(roleOf([badge({ icon: { iconType: 'OWNER' } })]), 'host');
});
