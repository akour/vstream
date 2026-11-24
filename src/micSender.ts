import { TAG_MIC, TAG_MIC_OPUS, sendControlBinary } from './control';
import { createOpusEncoder, opusSupported } from './opus';

/**
 * Studio window (control mode): captures this computer's microphone and sends
 * it to the engine as Opus (or, without WebCodecs, 16-bit stereo PCM, 48 kHz, in 40 ms chunks).
 */

const WORKLET = `
class MicCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(3840); this.n = 0; }
  process(inputs) {
    const L = inputs[0] && inputs[0][0], R = (inputs[0] && inputs[0][1]) || L;
    if (!L) return true;
    for (let i = 0; i < L.length; i++) {
      this.buf[this.n * 2] = Math.max(-1, Math.min(1, L[i])) * 32767;
      this.buf[this.n * 2 + 1] = Math.max(-1, Math.min(1, R[i])) * 32767;
      if (++this.n === 1920) {
        this.port.postMessage(this.buf.buffer, [this.buf.buffer]);
        this.buf = new Int16Array(3840);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('vss-mic-capture', MicCapture);
`;

let running: { deviceId: string; stop: () => void } | null = null;

/** Starts sending the mic ('' = default device). Returns an error message, or ''. */
export async function startMicSender(deviceId: string): Promise<string> {
  if (running?.deviceId === deviceId) return '';
  stopMicSender();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 },
    });
  } catch (e) {
    return `Microphone: ${(e as Error).message}`;
  }
  const ctx = new AudioContext({ sampleRate: 48000 });
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' })));
  const src = ctx.createMediaStreamSource(stream);
  const cap = new AudioWorkletNode(ctx, 'vss-mic-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' });
  const sink = ctx.createGain();
  sink.gain.value = 0;
  src.connect(cap).connect(sink).connect(ctx.destination);
  const enc = (await opusSupported()) ? createOpusEncoder((pkt) => sendControlBinary(TAG_MIC_OPUS, pkt, 256 * 1024)) : null;
  cap.port.onmessage = (e) => (enc ? enc.push(e.data as ArrayBuffer) : sendControlBinary(TAG_MIC, e.data as ArrayBuffer, 256 * 1024));
  ctx.resume().catch(() => {});
  running = {
    deviceId,
    stop: () => {
      cap.port.onmessage = null;
      enc?.close();
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => {});
    },
  };
  return '';
}

export function stopMicSender() {
  running?.stop();
  running = null;
}
