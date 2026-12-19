import { tdLogoUrl, type TdBroadcastLogos } from '@/lib/tdBroadcastLogos';
import './TdBroadcastLogos.css';

export default function TdBroadcastLogos({ logos }: { logos: TdBroadcastLogos | null }) {
  if (!logos) return null;
  const top = tdLogoUrl(logos.top_center_path);
  const bottom = tdLogoUrl(logos.bottom_right_path);
  return (
    <div className="td-broadcast-logos" aria-hidden="true">
      {top && <img className="td-broadcast-logo td-broadcast-logo--top" src={top} alt="" />}
      {bottom && <img className="td-broadcast-logo td-broadcast-logo--bottom" src={bottom} alt="" />}
    </div>
  );
}
