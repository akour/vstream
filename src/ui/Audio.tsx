import { MIC_CHANNEL, audioSettings, audioState, hasChannel, startAudio, useAudioVersion } from '../audio';
import { actions, findScene, useStore } from '../store';
import { isControl } from '../mode';
import { BUSY_STATES, takeMic, useOutputStatus } from '../output';
import { deviceName, micOwner, myDevice, useRemoteCams } from '../remoteCam';
import { micDeviceId } from './settings';
import type { AudioLayer, MonitorMode } from '../types';
import { Icon, Meter } from './kit';

function Channel({ id, name, icon, volume, muted, onVolume, onMute, monitor, onMonitor, note, extra }: {
  id: string; name: string; icon: 'mic' | 'vol'; volume: number; muted: boolean; onVolume: (v: number) => void; onMute: () => void;
  monitor?: MonitorMode; onMonitor?: (m: MonitorMode) => void; note?: string; extra?: React.ReactNode;
}) {
  const muteIcon = icon === 'mic' ? (muted ? 'micOff' : 'mic') : muted ? 'volOff' : 'vol';
  return (
    <div className={`chan${muted ? ' is-muted' : ''}`} title={note}>
      <button className={`icon-btn${muted ? ' muted' : ''}`} onClick={onMute} aria-label={(muted ? 'Unmute ' : 'Mute ') + name} title={muted ? 'Unmute' : 'Mute'}><Icon n={muteIcon} s={16} /></button>
      <span className="chan-name">{name}</span>
      <span className="chan-v">{Math.round(volume * 100)}%</span>
      <Meter channel={id} />
      <input type="range" min={0} max={1.5} step={0.01} value={volume} onChange={(e) => onVolume(+e.target.value)} onDoubleClick={() => onVolume(1)} aria-label={`${name} volume`} />
      {onMonitor && (
        <select className="chan-mon" value={monitor} onChange={(e) => onMonitor(e.target.value as MonitorMode)} aria-label={`Hear ${name} on this computer`} title="Hear it on this computer">
          <option value="off">Stream only</option>
          <option value="both">Stream + hear it</option>
          <option value="only">Only hear it</option>
        </select>
      )}
      {extra && <span className="chan-extra">{extra}</span>}
    </div>
  );
}

/** With the engine, while streaming: whose microphone is on (this phone, the laptop…), and taking it over. */
function MicSource() {
  useRemoteCams();
  const busy = BUSY_STATES.includes(useOutputStatus().state);
  if (!isControl() || !busy) return null;
  const owner = micOwner();
  if (owner === myDevice) return <span className="muted">From this device</span>;
  return (
    <>
      {owner && <span className="muted">From {deviceName(owner)} · </span>}
      <button className="link small" onClick={() => void takeMic(micDeviceId() ?? '')}>Use this device's mic</button>
    </>
  );
}

/** The mixer for what's on screen: the microphone plus every layer with sound. */
const MIC_DEFAULT = { volume: 1, muted: false };

export function AudioStrip() {
  useAudioVersion();
  const scene = useStore((s) => findScene(s.project, s.project.liveSceneId));
  const mic = useStore((s) => s.project.mic ?? MIC_DEFAULT); // a shared default: a new object each time would re-render forever
  const rows = scene.layers.filter((l): l is AudioLayer => l.type === 'plugin' || l.type === 'media');
  const off = audioState() !== 'running';
  return (
    <div className="mixer" aria-label="Audio">
      <div className="mixer-head">
        <span className="label">On-air audio</span>
        {off && <button className="chip warn" onClick={() => startAudio()} title="Browsers start sound only after a click: until then the meters stay still and you can't listen in"><Icon n="volOff" s={13} />Turn on sound</button>}
      </div>
      <div className="mixer-chans">
        <Channel id={MIC_CHANNEL} name="Microphone" icon="mic" volume={mic.volume} muted={mic.muted}
          onVolume={(volume) => actions.setMic({ volume })} onMute={() => actions.setMic({ muted: !mic.muted })}
          note={hasChannel(MIC_CHANNEL) ? undefined : 'The microphone is picked up while you stream or record.'}
          extra={<MicSource />} />
        {rows.map((l) => {
          const a = audioSettings(l);
          return (
            <Channel key={l.id} id={l.id} name={l.name} icon="vol" volume={a.volume} muted={a.muted} monitor={a.monitor}
              onVolume={(volume) => actions.updateLayer(l.id, { volume })} onMute={() => actions.updateLayer(l.id, { muted: !a.muted })}
              onMonitor={(monitor) => actions.updateLayer(l.id, { monitor })} note={l.visible ? undefined : 'Hidden: not playing on air.'} />
          );
        })}
      </div>
    </div>
  );
}
