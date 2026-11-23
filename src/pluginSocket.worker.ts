/// <reference lib="webworker" />
/**
 * Plugin sockets live in this worker, off the studio's main thread. The main
 * thread is busy drawing and encoding 1080×1920 video; if plugin audio passed
 * through it, those stalls would starve the audio buffer and cause ticks.
 * Here audio goes straight to the mixer's AudioWorklet through a MessagePort,
 * and images are decoded to ImageBitmaps before being handed to the renderer.
 */

interface Conn {
  id: string;
  ws: WebSocket | null;
  config: string;
  sent: string;
  active: boolean;
  sentActive: boolean | null;
  seq: number;
  shown: number;
  closed: boolean;
  audio: MessagePort | null;
  retryTimer?: number;
}

const conns = new Map<string, Conn>();
const post = (msg: unknown, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(msg, transfer);

function flush(c: Conn) {
  if (c.config && c.ws?.readyState === WebSocket.OPEN && c.sent !== c.config) {
    c.ws.send(c.config);
    c.sent = c.config;
  }
  if (c.ws?.readyState === WebSocket.OPEN && c.sentActive !== c.active) {
    c.ws.send(JSON.stringify({ type: 'active', active: c.active }));
    c.sentActive = c.active;
  }
}

function connect(c: Conn, origin: string) {
  const ws = new WebSocket(`${origin}/ws/plugin?id=${encodeURIComponent(c.id)}`);
  ws.binaryType = 'arraybuffer';
  c.ws = ws;
  c.sent = '';
  c.sentActive = null;
  ws.onopen = () => flush(c);
  ws.onmessage = (e) => {
    if (typeof e.data === 'string') {
      const msg = JSON.parse(e.data);
      if (msg.type === 'status') post({ type: 'status', id: c.id, status: msg.status });
      return;
    }
    const buf = e.data as ArrayBuffer;
    if (new Uint8Array(buf, 0, 1)[0] === 0x41) {
      // 'A' + 16-bit stereo PCM → straight to the mixer's audio thread
      if (c.audio) {
        const pcm = buf.slice(1);
        c.audio.postMessage(pcm, [pcm]);
      }
      return;
    }
    const mine = ++c.seq;
    createImageBitmap(new Blob([buf]))
      .then((bitmap) => {
        if (c.closed || mine < c.shown) return bitmap.close(); // an older frame finished decoding late
        c.shown = mine;
        post({ type: 'frame', id: c.id, bitmap }, [bitmap]);
      })
      .catch(() => {});
  };
  ws.onclose = () => {
    c.ws = null;
    if (c.closed) return;
    post({ type: 'status', id: c.id, status: { state: 'connecting', error: 'Reconnecting to the plugin renderer…' } });
    c.retryTimer = self.setTimeout(() => connect(c, origin), 2000);
  };
}

self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  let c = conns.get(m.id);
  switch (m.type) {
    case 'open':
      if (c) return;
      c = { id: m.id, ws: null, config: m.config, sent: '', active: m.active !== false, sentActive: null, seq: 0, shown: 0, closed: false, audio: null };
      conns.set(m.id, c);
      connect(c, m.origin);
      break;
    case 'config':
      if (!c) return;
      c.config = m.config;
      flush(c);
      break;
    case 'active':
      if (!c) return;
      c.active = !!m.active;
      flush(c);
      break;
    case 'reload':
      if (!c || c.ws?.readyState !== WebSocket.OPEN) return;
      flush(c);
      c.ws.send(JSON.stringify({ type: 'reload' }));
      break;
    case 'audio':
      if (!c) {
        (m.port as MessagePort).close();
        return;
      }
      c.audio?.close();
      c.audio = m.port;
      break;
    case 'close':
      if (!c) return;
      c.closed = true;
      clearTimeout(c.retryTimer);
      c.ws?.close();
      c.audio?.close();
      conns.delete(m.id);
      break;
  }
};
