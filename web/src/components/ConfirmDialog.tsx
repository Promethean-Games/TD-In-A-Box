import { useEffect, useRef } from 'react';
import './Join.css';

export default function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }: {
  title: string; message: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  return (
    <div className="join-dialog" role="alertdialog" aria-modal="true" aria-label={title}
      onKeyDown={(event) => { if (event.key === 'Escape') onCancel(); }}>
      <div>
        <h2>{title}</h2>
        <p>{message}</p>
        <button type="button" className="join-button join-button--primary" onClick={onConfirm}>{confirmLabel}</button>
        <button type="button" className="join-button" ref={cancel} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
