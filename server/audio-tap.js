// Injected into every plugin page before its own scripts run (headless Chromium).
// Collects everything the page plays (media elements and Web Audio) into one
// 48 kHz stereo bus and hands it to the backend as 16-bit PCM through the
// __vssAudio binding (a DevTools binding, so the page's CSP can't block it).
(() => {
  if (window.top !== window || window.__vssTap || typeof window.__vssAudio !== 'function') return;
  window.__vssTap = true;

  const RATE = 48000;
  const CHUNK = 1920; // 40 ms
  let ctx = null;
  let bus = null;
  const origConnect = AudioNode.prototype.connect;

  function ensure() {
    if (ctx) return ctx;
    ctx = new AudioContext({ sampleRate: RATE });
    bus = ctx.createMediaStreamDestination();
    ctx.resume().catch(() => {});
    pump(bus.stream.getAudioTracks()[0]);
    return ctx;
  }

  function send(int16) {
    const bytes = new Uint8Array(int16.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    window.__vssAudio(btoa(bin));
  }

  async function pump(track) {
    const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
    let out = new Int16Array(CHUNK * 2);
    let fill = 0;
    let silent = true;
    for (;;) {
      const { value: ad, done } = await reader.read();
      if (done) return;
      const n = ad.numberOfFrames;
      const L = new Float32Array(n);
      const R = new Float32Array(n);
      ad.copyTo(L, { planeIndex: 0, format: 'f32-planar' });
      ad.copyTo(R, { planeIndex: ad.numberOfChannels > 1 ? 1 : 0, format: 'f32-planar' });
      ad.close();
      for (let i = 0; i < n; i++) {
        const l = Math.max(-1, Math.min(1, L[i]));
        const r = Math.max(-1, Math.min(1, R[i]));
        if (l !== 0 || r !== 0) silent = false;
        out[fill * 2] = l * 0x7fff;
        out[fill * 2 + 1] = r * 0x7fff;
        if (++fill === CHUNK) {
          if (!silent) send(out); // pure digital silence is not worth sending
          out = new Int16Array(CHUNK * 2);
          fill = 0;
          silent = true;
        }
      }
    }
  }

  // ---- <audio>/<video> elements (incl. MSE players like Twitch/YouTube) ----
  const tapped = new WeakSet();
  function tapElement(el) {
    if (tapped.has(el) || typeof el.captureStream !== 'function') return;
    tapped.add(el);
    ensure();
    let stream;
    try {
      stream = el.captureStream();
    } catch {
      return; // e.g. cross-origin media without CORS
    }
    const connect = () => {
      for (const t of stream.getAudioTracks()) {
        if (t.__vss) continue;
        t.__vss = true;
        origConnect.call(ctx.createMediaStreamSource(new MediaStream([t])), bus);
      }
    };
    connect();
    stream.addEventListener('addtrack', connect);
  }
  document.addEventListener('play', (e) => e.target instanceof HTMLMediaElement && tapElement(e.target), true);
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    const result = origPlay.apply(this, args);
    try { tapElement(this); } catch { /* never break the page */ }
    return result;
  };

  // ---- Web Audio (games, synths): mirror anything sent to the speakers ----
  AudioNode.prototype.connect = function (dest, ...rest) {
    const result = origConnect.call(this, dest, ...rest);
    try {
      const c = this.context;
      if (dest instanceof AudioDestinationNode && c !== ctx && c instanceof AudioContext) {
        if (!c.__vssDest) {
          ensure();
          c.__vssDest = c.createMediaStreamDestination();
          origConnect.call(ctx.createMediaStreamSource(c.__vssDest.stream), bus);
        }
        origConnect.call(this, c.__vssDest);
      }
    } catch { /* never break the page */ }
    return result;
  };
})();
