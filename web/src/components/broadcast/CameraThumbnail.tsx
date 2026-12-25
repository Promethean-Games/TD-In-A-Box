import { useEffect, useRef } from 'react';

export default function CameraThumbnail({ name, stream, selected, onSelect }: {
  name: string;
  stream: MediaStream | null;
  selected: boolean;
  onSelect: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    if (stream) void video.play().catch(() => undefined);
    return () => { video.srcObject = null; };
  }, [stream]);

  return <button type="button" className={`broadcast-camera-thumbnail${selected ? ' selected' : ''}`}
    aria-pressed={selected} onClick={onSelect}>
    {stream ? <video ref={videoRef} muted playsInline aria-hidden="true" /> :
      <span className="broadcast-camera-thumbnail-empty" aria-hidden="true">Preview unavailable</span>}
    <span>{name}{selected ? ' · Selected' : ''}</span>
  </button>;
}
