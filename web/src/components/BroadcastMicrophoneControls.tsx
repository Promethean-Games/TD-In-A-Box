import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import './BroadcastMicrophoneControls.css';

const SYSTEM_DEFAULT = '';
const NO_MICROPHONE = 'none';

export default function BroadcastMicrophoneControls() {
  const [deviceId, setDeviceId] = useState(SYSTEM_DEFAULT);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [muted, setMuted] = useState(false);
  const [level, setLevel] = useState(0);
  const [warning, setWarning] = useState('');
  const [deviceWarning, setDeviceWarning] = useState('');
  const [retry, setRetry] = useState(0);
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  useEffect(() => {
    const media = navigator.mediaDevices;
    let active = true;
    let sequence = 0;
    const refresh = async () => {
      if (!media?.enumerateDevices) {
        if (active) setDeviceWarning('Microphone device enumeration is unavailable in this browser.');
        return;
      }
      const request = ++sequence;
      try {
        const inputs = (await media.enumerateDevices()).filter((device) => device.kind === 'audioinput');
        if (!active || request !== sequence) return;
        setDevices(inputs);
        setDeviceWarning('');
      } catch {
        if (active && request === sequence) setDeviceWarning('Unable to list microphones. Check browser permissions.');
      }
    };
    void refresh();
    media?.addEventListener?.('devicechange', refresh);
    return () => {
      active = false;
      media?.removeEventListener?.('devicechange', refresh);
    };
  }, [retry, deviceId, inventoryRevision]);

  useEffect(() => {
    let active = true;
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    let frame = 0;
    let track: MediaStreamTrack | null = null;

    const release = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      source?.disconnect();
      analyser?.disconnect();
      source = null;
      analyser = null;
      if (context) {
        const closing = context;
        context = null;
        void closing.close().catch((error: unknown) => console.warn('Unable to close microphone meter:', error));
      }
      if (track) track.onended = null;
      if (trackRef.current === track) trackRef.current = null;
      stream?.getTracks().forEach((item) => item.stop());
      stream = null;
      track = null;
    };

    setLevel(0);
    setWarning('');
    if (deviceId === NO_MICROPHONE) return () => { active = false; release(); };
    if (!navigator.mediaDevices?.getUserMedia) {
      setWarning('Microphone access is unavailable in this browser.');
      return () => { active = false; release(); };
    }

    const capture = async () => {
      try {
        const acquired = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: deviceId === SYSTEM_DEFAULT ? true : { deviceId: { exact: deviceId } }
        });
        if (!active) {
          acquired.getTracks().forEach((item) => item.stop());
          return;
        }
        stream = acquired;
        track = acquired.getAudioTracks()[0] ?? null;
        if (!track || track.readyState !== 'live') throw new Error('The selected microphone did not provide a live audio track.');
        track.enabled = !mutedRef.current;
        trackRef.current = track;
        track.onended = () => {
          if (!active) return;
          release();
          setLevel(0);
          setWarning('Microphone disconnected. Select another input or retry.');
        };
        setInventoryRevision((value) => value + 1);
        try {
          context = new AudioContext();
          source = context.createMediaStreamSource(acquired);
          analyser = context.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const samples = new Uint8Array(analyser.fftSize);
          if (context.state === 'suspended') await context.resume();
          if (!active || !track || !analyser) return;
          const updateLevel = () => {
            if (!active || !analyser || !track) return;
            analyser.getByteTimeDomainData(samples);
            let sum = 0;
            for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
            setLevel(track.enabled ? Math.min(100, Math.round(Math.sqrt(sum / samples.length) * 200)) : 0);
            frame = requestAnimationFrame(updateLevel);
          };
          updateLevel();
        } catch {
          if (active && track) setWarning('Microphone captured, but the input level meter is unavailable.');
        }
      } catch (error) {
        if (!active) return;
        release();
        const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : '';
        const message = name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow access in your browser and retry.'
          : error instanceof Error ? error.message : 'Unable to access the microphone.';
        setWarning(message);
      }
    };
    void capture();
    return () => {
      active = false;
      release();
    };
  }, [deviceId, retry]);

  const toggleMute = () => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    if (trackRef.current) trackRef.current.enabled = !next;
    if (next) setLevel(0);
    setMuted(next);
  };

  return (
    <section className="broadcast-microphone-setup" aria-label="Microphone setup">
      <strong>Microphone setup</strong>
      <p>Local setup only. Broadcast audio integration is pending; these controls do not change audio sent to viewers.</p>
      <label className="control-group">
        <span>Audio Input</span>
        <select value={deviceId} onChange={(event) => setDeviceId(event.target.value)}>
          <option value={SYSTEM_DEFAULT}>System Default</option>
          <option value={NO_MICROPHONE}>No Microphone</option>
          {deviceId !== SYSTEM_DEFAULT && deviceId !== NO_MICROPHONE && !devices.some((device) => device.deviceId === deviceId) &&
            <option value={deviceId}>Selected microphone unavailable</option>}
          {devices.filter((device) => device.deviceId && device.deviceId !== 'default' && device.deviceId !== NO_MICROPHONE)
            .map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>
            ))}
        </select>
      </label>
      <button type="button" className={`secondary-action microphone-mute ${muted ? 'is-muted' : ''}`}
        onClick={toggleMute} aria-pressed={muted}>
        {muted ? <MicOff size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
        {muted ? 'Unmute setup microphone' : 'Mute setup microphone'}
      </button>
      <label className="microphone-level">
        <span>Microphone input level</span>
        <meter min={0} max={100} value={level}>{level}%</meter>
      </label>
      {deviceWarning && <p role="status">{deviceWarning}</p>}
      {warning && <p role="alert">{warning} <button type="button" className="small-action-btn" onClick={() => setRetry((value) => value + 1)}>Retry microphone</button></p>}
    </section>
  );
}
