import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import './Join.css';

/** Encodes a public navigation link only. Never pass a private or credentialed URL. */
export default function QrShare({ title, url }: { title: string; url: string }) {
  const [image, setImage] = useState('');
  const [open, setOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    setImage('');
    void QRCode.toDataURL(url, { width: 1024, margin: 2 })
      .then((value) => { if (active) setImage(value); })
      .catch(() => { if (active) setMessage('Unable to create the QR code.'); });
    return () => { active = false; };
  }, [url]);

  const run = async (action: () => Promise<void>, success: string) => {
    try {
      await action();
      setMessage(success);
    } catch (failure) {
      if (failure instanceof DOMException && failure.name === 'AbortError') return;
      setMessage('That did not work. Copy the link below instead.');
    }
  };

  const print = () => {
    setFullscreen(true);
    document.body.classList.add('printing-qr');
    window.addEventListener('afterprint', () => document.body.classList.remove('printing-qr'), { once: true });
    window.setTimeout(() => window.print(), 100);
  };

  return (
    <div className="join-card">
      <h3>{title}</h3>
      <p className="join-muted">{url}</p>
      <div className="join-row">
        <button type="button" className="join-button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? 'Hide QR code' : 'Display QR code'}
        </button>
        <button type="button" className="join-button" disabled={!image} onClick={() => setFullscreen(true)}>Fullscreen</button>
        {image && <a className="join-button" href={image} download={`${title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-qr.png`}>Download PNG</a>}
        <button type="button" className="join-button" disabled={!image} onClick={print}>Print</button>
        <button type="button" className="join-button" onClick={() => void run(() => navigator.clipboard.writeText(url), 'Link copied.')}>Copy link</button>
        {typeof navigator.share === 'function' &&
          <button type="button" className="join-button" onClick={() => void run(() => navigator.share({ title, url }), 'Shared.')}>Share</button>}
      </div>
      {open && image && <img className="join-qr" src={image} alt={`QR code for ${title}`} />}
      {message && <p role="status">{message}</p>}
      {fullscreen && image && (
        <div className="join-qr-fullscreen" role="dialog" aria-modal="true" aria-label={`${title} QR code`}>
          <h2>{title}</h2>
          <img src={image} alt={`QR code for ${title}`} />
          <p>{url}</p>
          <button type="button" className="join-button join-button--primary" autoFocus onClick={() => {
            setFullscreen(false);
            document.body.classList.remove('printing-qr');
          }}>Close</button>
        </div>
      )}
    </div>
  );
}
