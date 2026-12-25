import type { RelayHealth } from '@/lib/relayHealth';

export default function WebrtcDiagnosticsPanel({ value, role, playback }: {
  value: RelayHealth; role: 'director' | 'viewer'; playback?: string;
}) {
  return <details>
    <summary>WebRTC diagnostics</summary>
    <p>Signaling: {value.signaling}</p>
    <p>TURN request: {value.turn}</p>
    {role === 'director' && <><p>Viewer requests received: {value.requests}</p><p>Active peers: {value.peers}</p></>}
    <p>{role === 'director' ? 'Outgoing' : 'Incoming'} video track: {value.track}</p>
    <p>ICE connection{role === 'director' ? ' (latest peer)' : ''}: {value.ice}</p>
    <p>Peer connection{role === 'director' ? ' (latest peer)' : ''}: {value.connection}</p>
    <p>Offer: {value.offer}</p>
    <p>Answer: {value.answer}</p>
    <p>ICE candidates sent / received: {value.candidatesSent} / {value.candidatesReceived}</p>
    <p>ICE candidate send failures: {value.candidateSendFailures}</p>
    <p>Video bytes {role === 'director' ? 'sent (all active peers)' : 'received'}: {value.bytes ?? 'Unavailable'}</p>
    <p>Frames {role === 'director' ? 'encoded (all active peers)' : 'decoded'}: {value.frames ?? 'Unavailable'}</p>
    {value.statsError && <p>Video statistics unavailable.</p>}
    {role === 'viewer' && <p>Playback: {playback ?? 'Not started'}</p>}
  </details>;
}
