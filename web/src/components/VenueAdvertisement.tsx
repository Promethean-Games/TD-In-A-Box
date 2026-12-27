import { useState } from 'react';
import { getPublicAssetPath } from '@/lib/appPaths';
import { venueAssetUrl, type PlacementId, type VenuePlacement } from '@/lib/venueAdvertising';

export default function VenueAdvertisement({ placement, id }: { placement?: VenuePlacement; id: PlacementId }) {
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const desktop = placement?.desktop_path;
  const custom = Boolean(desktop && desktop !== failedPath && placement?.destination_url);
  const href = custom ? placement!.destination_url! : 'https://play.google.com/store/apps/details?id=com.parforthecourse.app';
  const image = custom ? venueAssetUrl(desktop) : getPublicAssetPath('images/par-for-the-course-desktop.png');
  const mobile = custom ? venueAssetUrl(placement?.mobile_path || desktop) : getPublicAssetPath('images/par-for-the-course-mobile.png');
  return <a className={id === 'TDTV-08' ? 'viewer-ad-08' : `viewer-ad viewer-ad--${id.slice(-2)}`}
    href={href} target="_blank" rel="noopener noreferrer"
    aria-label={custom ? `Advertisement: ${placement!.alt_text} (opens in a new tab)` : 'Advertisement: Par for the Course on Google Play (opens in a new tab)'}>
    <picture>
      <source media="(max-width: 600px)" srcSet={mobile ?? undefined} width="320" height="50" />
      <img src={image ?? undefined} width="970" height="90"
        alt={custom ? placement!.alt_text : 'Par for the Course: play 18 holes on your pool table. Get it on Google Play.'}
        loading="lazy" onError={() => { if (custom && desktop) setFailedPath(desktop); }} />
    </picture>
  </a>;
}
