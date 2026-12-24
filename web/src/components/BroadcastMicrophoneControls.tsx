import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';
import './BroadcastMicrophoneControls.css';

const SYSTEM_DEFAULT = '';
const NO_MICROPHONE = 'none';
const CAMERA_AUDIO = 'camera-audio';

interface Props {
  onChange: (track: MediaStreamTrack | null, deviceId: string) => Promise<void>;
  initialUseCameraAudio?: boolean;
  onMuteChange?: () => void;
}

export default function BroadcastMicrophoneControls({ onChange, initialUseCameraAudio = false, onMuteChange }: Props) {
  const [initialDevice] = useState(initialUseCameraAudio ? CAMERA_AUDIO : SYSTEM_DEFAULT);
  const [deviceId, setDeviceId] = useState(initialDevice);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [muted, setMuted] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [level, setLevel] = useState(0);
  const [warning, setWarning] = useState('');
  const [deviceWarning, setDeviceWarning] = useState('');
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const currentRef = useRef<{ stream: MediaStream | null; deviceId: string }>({ stream: null, deviceId: initialDevice });
  const requestedRef = useRef(initialDevice);
  const mutedRef = useRef(false);
  const pendingTrackRef = useRef<MediaStreamTrack | null>(null);
  const generationRef = useRef(0);
  const mountedRef = useRef(false);
  const handoffRef = useRef<Promise<void>>(Promise.resolve());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const selectDevice = useCallback((nextId: string) => {
    requestedRef.current = nextId;
    const generation = ++generationRef.current;
    setSwitching(true);
    setWarning('');

    void (async () => {
      let candidate: MediaStream | null = null;
      try {
        if (nextId !== NO_MICROPHONE && nextId !== CAMERA_AUDIO) {
          if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is unavailable in this browser.');
          candidate = await navigator.mediaDevices.getUserMedia({
            video: false,
            audio: nextId === SYSTEM_DEFAULT ? true : { deviceId: { exact: nextId } }
          });
          const track = candidate.getAudioTracks()[0];
          if (!track || track.readyState !== 'live') throw new Error('The selected microphone did not provide a live audio track.');
        }
        if (!mountedRef.current || generation !== generationRef.current) {
          candidate?.getTracks().forEach((track) => track.stop());
          return;
        }
        const replacement = candidate;
        const handoff = handoffRef.current.catch(() => undefined).then(async () => {
          if (!mountedRef.current || generation !== generationRef.current) {
            replacement?.getTracks().forEach((track) => track.stop());
            return;
          }
          const track = replacement?.getAudioTracks()[0] ?? null;
          if (track) track.enabled = !mutedRef.current;
          pendingTrackRef.current = track;
          try {
            await onChangeRef.current(track, nextId);
            if (track && track.readyState !== 'live') {
              const previous = currentRef.current;
              await onChangeRef.current(previous.stream?.getAudioTracks()[0] ?? null, previous.deviceId);
              throw new Error('The selected microphone disconnected during the switch');
            }
          } catch (error) {
            throw new Error(`Unable to switch broadcast audio: ${error instanceof Error ? error.message : 'unknown error'}. Check broadcast audio and retry.`);
          } finally {
            if (pendingTrackRef.current === track) pendingTrackRef.current = null;
          }
          const previous = currentRef.current.stream;
          currentRef.current = { stream: replacement, deviceId: nextId };
          if (track) {
            track.enabled = !mutedRef.current;
            track.onended = () => {
              if (!mountedRef.current || currentRef.current.stream !== replacement) return;
              replacement?.getTracks().forEach((item) => { item.onended = null; item.stop(); });
              currentRef.current = { stream: null, deviceId: nextId };
              setStream(null);
              setWarning('Microphone disconnected. Select another input or retry.');
              setLevel(0);
            };
          }
          if (previous !== replacement) {
            previous?.getTracks().forEach((item) => { item.onended = null; item.stop(); });
          }
          if (!mountedRef.current) {
            replacement?.getTracks().forEach((item) => item.stop());
            return;
          }
          setStream(replacement);
          setInventoryRevision((value) => value + 1);
          setDeviceId(nextId);
          if (generation === generationRef.current) setSwitching(false);
        });
        handoffRef.current = handoff;
        await handoff;
      } catch (error) {
        candidate?.getTracks().forEach((track) => {
          if (currentRef.current.stream !== candidate) track.stop();
        });
        if (!mountedRef.current || generation !== generationRef.current) return;
        setDeviceId(currentRef.current.deviceId);
        setSwitching(false);
        const name = typeof error === 'object' && error !== null && 'name' in error ? error.name : '';
        setWarning(name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow access in your browser and retry.'
          : error instanceof Error ? error.message : 'Unable to access the microphone.');
      }
    })();
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (initialDevice !== CAMERA_AUDIO) selectDevice(initialDevice);
    const generation = generationRef;
    return () => {
      mountedRef.current = false;
      generation.current++;
      currentRef.current.stream?.getTracks().forEach((track) => { track.onended = null; track.stop(); });
      currentRef.current = { stream: null, deviceId: initialDevice };
    };
  }, [initialDevice, selectDevice]);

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
    return () => { active = false; media?.removeEventListener?.('devicechange', refresh); };
  }, [inventoryRevision]);

  useEffect(() => {
    setLevel(0);
    if (!stream) return;
    let active = true;
    let context: AudioContext | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let analyser: AnalyserNode | null = null;
    let frame = 0;
    const start = async () => {
      try {
        context = new AudioContext();
        source = context.createMediaStreamSource(stream);
        analyser = context.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        if (context.state === 'suspended') await context.resume();
        const update = () => {
          if (!active || !analyser) return;
          analyser.getByteTimeDomainData(samples);
          let sum = 0;
          for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
          setLevel(mutedRef.current ? 0 : Math.min(100, Math.round(Math.sqrt(sum / samples.length) * 200)));
          frame = requestAnimationFrame(update);
        };
        update();
      } catch {
        if (active) setWarning('Microphone captured, but the input level meter is unavailable.');
      }
    };
    void start();
    return () => {
      active = false;
      if (frame) cancelAnimationFrame(frame);
      source?.disconnect();
      analyser?.disconnect();
      if (context) void context.close().catch((error: unknown) => console.warn('Unable to close microphone meter:', error));
    };
  }, [stream]);

  const toggleMute = () => {
    const next = !mutedRef.current;
    onMuteChange?.();
    mutedRef.current = next;
    currentRef.current.stream?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    if (pendingTrackRef.current) pendingTrackRef.current.enabled = !next;
    if (next) setLevel(0);
    setMuted(next);
  };

  return (
    <section className="broadcast-microphone-setup" aria-label="Microphone setup">
      <strong>Microphone setup</strong>
      <p role="status">{deviceId === CAMERA_AUDIO ? 'Camera audio' : deviceId === NO_MICROPHONE ? 'No Microphone'
        : !stream || stream.getAudioTracks()[0]?.readyState !== 'live' ? 'Microphone Unavailable'
          : muted ? 'Muted' : 'Microphone Active'}</p>
      {switching && <p role="status">Switching microphone…</p>}
      <label className="control-group">
        <span>Audio Input</span>
        <select value={deviceId} onChange={(event) => selectDevice(event.target.value)}>
          <option value={SYSTEM_DEFAULT}>System Default</option>
          <option value={NO_MICROPHONE}>No Microphone</option>
          <option value={CAMERA_AUDIO}>Camera audio</option>
          {deviceId !== SYSTEM_DEFAULT && deviceId !== NO_MICROPHONE && deviceId !== CAMERA_AUDIO && !devices.some((device) => device.deviceId === deviceId) &&
            <option value={deviceId}>Selected microphone unavailable</option>}
          {devices.filter((device) => device.deviceId && device.deviceId !== 'default' && device.deviceId !== NO_MICROPHONE)
            .map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>
            ))}
        </select>
      </label>
      <button type="button" className={`secondary-action microphone-mute ${muted ? 'is-muted' : ''}`}
        onClick={toggleMute} aria-pressed={muted} disabled={deviceId === CAMERA_AUDIO}>
        {muted ? <MicOff size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
        {muted ? 'Unmute microphone' : 'Mute microphone'}
      </button>
      <label className="microphone-level">
        <span>Microphone input level</span>
        <meter min={0} max={100} value={level}>{level}%</meter>
      </label>
      {deviceWarning && <p role="status">{deviceWarning}</p>}
      {warning && <p role="alert">{warning} <button type="button" className="small-action-btn" onClick={() => selectDevice(requestedRef.current)}>Retry microphone</button></p>}
    </section>
  );
}
