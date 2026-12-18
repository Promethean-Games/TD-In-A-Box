import { useRef, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import './DirectorWelcomeModal.css';
import { trackConversion, type ConversionFeature } from '@/lib/conversionAnalytics';

export default function PremiumFeatureOffer({ title, description, feature = 'instant_replay', minimum = 'Pro+',
  triggerContent, triggerClassName = 'premium-feature-offer', triggerStyle, option = false }: {
  title: string;
  description: string;
  feature?: ConversionFeature;
  minimum?: 'Pro' | 'Pro+';
  triggerContent?: ReactNode;
  triggerClassName?: string;
  triggerStyle?: CSSProperties;
  option?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className={triggerClassName} style={triggerStyle}
        role={option ? 'option' : undefined} aria-selected={option ? false : undefined} onClick={() => {
        trackConversion('premium_feature_clicked', 'tournament', feature);
        dialog.current?.showModal();
        trackConversion('upgrade_modal_viewed', 'tournament', feature);
      }}>
        {triggerContent ?? <><span aria-hidden="true">🔒</span> {minimum} · Learn more</>}
      </button>
      <dialog ref={dialog} className="director-welcome" aria-label={`Unlock ${title}`}>
        <h2>Unlock {title}</h2>
        <p>{description}</p>
        {minimum === 'Pro' && <p>Available with Pro or higher; Pro+ includes this feature.</p>}
        <div className="director-welcome__actions">
          <Link className="director-gold-button" to={`/account?section=billing&origin=tournament&feature=${feature}`} target="_blank" rel="noopener noreferrer"
            onClick={() => trackConversion('upgrade_button_clicked', 'tournament', feature)}>
            Upgrade to Pro+
          </Link>
          <button type="button" onClick={() => dialog.current?.close()}>Maybe Later</button>
        </div>
      </dialog>
    </>
  );
}
