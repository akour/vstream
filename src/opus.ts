/**
 * Opus for the audio that travels between the engine and studio windows (the
 * microphone up, the monitor mix down): about 12 KB/s instead of 188 KB/s of raw
 * PCM, which matters once the engine runs in the cloud. Uses the browser's
 * WebCodecs AudioEncoder/AudioDecoder; callers fall back to raw PCM without them.
 *
 * PCM in and out is what the rest of vStream uses: 16-bit stereo, 48 kHz, interleaved.
 */

const RATE = 48000;
const CHANNELS = 2;
const CONFIG = { codec: 'opus', sampleRate: RATE, numberOfChannels: CHANNELS };

let support: Promise<boolean> | null = null;
/** Whether this browser can encode and decode Opus with WebCodecs. */
export function opusSupported() {
  support ??= (async () => {
    if (typeof AudioEncoder === 'undefined' || typeof AudioDecoder === 'undefined') return false;
    try {
      const [e, d] = await Promise.all([AudioEncoder.isConfigSupported({ ...CONFIG, bitrate: 96_000 }), AudioDecoder.isConfigSupported(CONFIG)]);
      return Boolean(e.supported && d.supported);
    } catch {
      return false;
    }
  })();
  return support;
}

export interface OpusEncoderHandle { push(pcm: ArrayBuffer): void; close(): void }

/** PCM chunks in, Opus packets out (one packet ≈ 20 ms). */
export function createOpusEncoder(onPacket: (packet: Uint8Array) => void, bitrate = 96_000): OpusEncoderHandle {
  let ts = 0;
  const enc = new AudioEncoder({
    output: (chunk) => {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      onPacket(bytes);
    },
    error: (e) => console.error('[opus] encoder', e.message),
  });
  enc.configure({ ...CONFIG, bitrate });
  return {
    push(pcm) {
      if (enc.state !== 'configured') return;
      const frames = pcm.byteLength / 2 / CHANNELS;
      const data = new AudioData({ format: 's16', sampleRate: RATE, numberOfFrames: frames, numberOfChannels: CHANNELS, timestamp: ts, data: pcm });
      ts += Math.round((frames / RATE) * 1e6);
      enc.encode(data);
      data.close();
    },
    close() { if (enc.state !== 'closed') enc.close(); },
  };
}

export interface OpusDecoderHandle { push(packet: Uint8Array): void; close(): void }

/** Opus packets in, PCM chunks out. */
export function createOpusDecoder(onPcm: (pcm: ArrayBuffer) => void): OpusDecoderHandle {
  let ts = 0;
  const dec = new AudioDecoder({
    output: (data) => {
      try { onPcm(toS16(data)); } finally { data.close(); }
    },
    error: (e) => console.error('[opus] decoder', e.message),
  });
  dec.configure(CONFIG);
  return {
    push(packet) {
      if (dec.state !== 'configured') return;
      dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: ts, data: packet }));
      ts += 20_000;
    },
    close() { if (dec.state !== 'closed') dec.close(); },
  };
}

/** Any decoded AudioData → 16-bit interleaved stereo. */
function toS16(d: AudioData): ArrayBuffer {
  const n = d.numberOfFrames;
  const out = new Int16Array(n * CHANNELS);
  const planes: Float32Array[] = [];
  for (let c = 0; c < CHANNELS; c++) {
    const plane = new Float32Array(n);
    d.copyTo(plane, { planeIndex: Math.min(c, d.numberOfChannels - 1), format: 'f32-planar' });
    planes.push(plane);
  }
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < CHANNELS; c++) out[i * CHANNELS + c] = Math.max(-1, Math.min(1, planes[c][i])) * 32767;
  }
  return out.buffer;
}
