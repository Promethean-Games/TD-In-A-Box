import { useEffect, useState } from 'react';
import type { PlayerIntroduction as Introduction } from '@/lib/playerIntroduction';
import './PlayerIntroduction.css';

export default function PlayerIntroduction({ intro, suppressed = false }: { intro: Introduction | null; suppressed?: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (!intro) return;
    const remaining = intro.expiresAt - Date.now();
    if (remaining <= 0) return;
    const fade = window.setTimeout(() => setNow(Date.now()), Math.max(0, remaining - 400));
    const end = window.setTimeout(() => setNow(Date.now()), remaining);
    return () => { window.clearTimeout(fade); window.clearTimeout(end); };
  }, [intro]);
  if (!intro || suppressed || now >= intro.expiresAt) return null;
  return <section className={`standalone-lower-third player-introduction ${now >= intro.expiresAt - 400 ? 'player-introduction--leaving' : ''}`}
    aria-label="Player introduction">
    {intro.players.map((player, index) => <div className={`standalone-lower-third__player standalone-lower-third__player--${index + 1} player-introduction__player player-introduction__player--${index + 1}`} key={index}>
      <strong title={player.name}>{player.name}</strong>
      {player.comment.trim() && <span title={player.comment}>{player.comment}</span>}
      <small>Race to {player.raceTo}</small>
    </div>).reduce<React.ReactNode[]>((nodes, item, index) => {
      if (index === 1) nodes.push(<div className="standalone-lower-third__center" key="versus"><b>VS</b><span>{intro.gameType}</span></div>);
      nodes.push(item);
      return nodes;
    }, [])}
  </section>;
}
