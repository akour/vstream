import { playRemoteMonitor } from './audio';
import { TAG_MONITOR, TAG_MONITOR_OPUS, connectControl, onControlBinary, onControlOpen, onControl, sendControl } from './control';
import { createOpusDecoder, type OpusDecoderHandle } from './opus';
import { wireControlOutput } from './output';
import { startRemote } from './remote';
import { startRemoteCamSender } from './remoteCam';
import { getState, setState, subscribe } from './store';

/**
 * Studio window while the engine runs on the backend: every change to the
 * scenes (and any running transition) goes to the engine right away, and the
 * engine's monitor audio plays on this computer's speakers.
 */
export function runControl() {
  startRemote();
  wireControlOutput();
  startRemoteCamSender(); // this device's camera, when a layer in the stream uses it

  let last: { project: unknown; transition: unknown; edit: string } | null = null;
  let timer: number | undefined;
  const remember = () => { const s = getState(); last = { project: s.project, transition: s.transition, edit: s.targetSceneId }; };
  // initial: this window's first word after (re)connecting. The backend keeps the latest scenes and
  // ignores it if it has them (sending those instead), so an old copy never overwrites newer edits.
  const send = (initial = false) => {
    timer = undefined;
    const { project, transition } = getState();
    remember();
    sendControl({
      type: 'state',
      ...(initial ? { initial: true } : {}),
      project,
      transition: transition && { ...transition, elapsed: performance.now() - transition.start },
      editSceneId: getState().targetSceneId,
    });
  };
  // Another window changed the scenes (or this one reconnected): follow them, without sending them back.
  let adopting = false;
  onControl((msg) => {
    if (msg.type !== 'state' || !msg.project) return;
    const t = msg.transition;
    adopting = true;
    setState((s) => ({
      ...s,
      loaded: true,
      project: msg.project,
      transition: t
        ? (s.transition && s.transition.fromId === t.fromId && s.transition.toId === t.toId ? s.transition : { ...t, start: performance.now() - (t.elapsed || 0) })
        : null,
    }));
    adopting = false;
    remember();
  });
  subscribe(() => {
    const { project, transition, loaded } = getState();
    if (!loaded || adopting) return;
    if (!last) return send(true); // just loaded: let the backend say whether newer scenes exist
    if (last && last.project === project && last.transition === transition && last.edit === getState().targetSceneId) return;
    // Transitions and scene switches go immediately; dragging sends at most ~30 updates a second.
    if (transition !== last?.transition) {
      clearTimeout(timer);
      send();
    } else timer ??= window.setTimeout(send, 33);
  });
  // Previews come 10 times a second while this window is on screen, rarely while it isn't.
  const sendView = () => sendControl({ type: 'view', visible: document.visibilityState === 'visible' });
  document.addEventListener('visibilitychange', sendView);
  onControlOpen(() => {
    if (getState().loaded) send(true);
    sendView();
  });
  let monitor: OpusDecoderHandle | null = null;
  onControlBinary((tag, data) => {
    if (tag === TAG_MONITOR) playRemoteMonitor(data.slice().buffer);
    else if (tag === TAG_MONITOR_OPUS) {
      monitor ??= createOpusDecoder((pcm) => playRemoteMonitor(pcm));
      monitor.push(data.slice());
    }
  });
  connectControl();
}
