import { useEffect, useState } from 'react';

/** Needs two presses within a few seconds, so one slip never deletes anything. */
export function ConfirmButton({ label, confirm = 'Press again to delete', name, disabled = false, small = false, onConfirm }: { label: string; confirm?: string; name?: string; disabled?: boolean; small?: boolean; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(timer);
  }, [armed]);
  const text = armed ? confirm : label;
  return (
    <button
      type="button" className={`btn btn--ghost${small ? ' btn--sm' : ''}`} disabled={disabled} aria-label={name ? `${text}: ${name}` : undefined}
      onClick={() => {
        setArmed(!armed);
        if (armed) onConfirm();
      }}
    >
      <span className="btn__label" aria-live="polite">{text}</span>
    </button>
  );
}
