import { useEffect, useRef, type ReactNode } from 'react';

export default function MatchDialog({ title, children, onCancel }: { title: string; children: ReactNode; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} className="match-dialog" aria-label={title} onCancel={(event) => { event.preventDefault(); onCancel(); }}>
    <h2>{title}</h2>{children}
  </dialog>;
}
