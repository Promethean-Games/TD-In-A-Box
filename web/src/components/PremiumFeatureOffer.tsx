import { useRef } from 'react';
import { Link } from 'react-router-dom';
import './DirectorWelcomeModal.css';

export default function PremiumFeatureOffer({ title, description }: { title: string; description: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="premium-feature-offer" onClick={() => dialog.current?.showModal()}>
        <span aria-hidden="true">🔒</span> Pro+ · Learn more
      </button>
      <dialog ref={dialog} className="director-welcome" aria-label={`Unlock ${title}`}>
        <h2>Unlock {title}</h2>
        <p>{description}</p>
        <div className="director-welcome__actions">
          <Link className="director-gold-button" to="/account?section=billing" target="_blank" rel="noopener noreferrer">
            Upgrade to Pro+
          </Link>
          <button type="button" onClick={() => dialog.current?.close()}>Maybe Later</button>
        </div>
      </dialog>
    </>
  );
}
