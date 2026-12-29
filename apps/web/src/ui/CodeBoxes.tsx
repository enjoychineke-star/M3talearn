import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';

export const CODE_LENGTH = 6;
export const NO_DIGITS: readonly string[] = Array.from({ length: CODE_LENGTH }, () => '');

/** Six boxes for a 6-digit code. Typing moves on, pasting fills them all, and a complete code is handed over at once. */
export function CodeBoxes({ digits, bad, onChange, onComplete }: { digits: readonly string[]; bad: boolean; onChange: (digits: readonly string[]) => void; onComplete: (code: string) => void }) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const empty = digits.every((d) => !d);
  useEffect(() => {
    if (bad && empty) boxes.current[0]?.focus();
  }, [bad, empty]);
  const fill = (at: number, text: string) => {
    const chars = text.replace(/\D/g, '').slice(0, CODE_LENGTH - at).split('');
    const next = digits.map((d, i) => (i === at && chars.length === 0 ? '' : (chars[i - at] ?? d)));
    onChange(next);
    if (chars.length > 0) boxes.current[Math.min(at + chars.length, CODE_LENGTH - 1)]?.focus();
    if (chars.length > 0 && next.every(Boolean)) onComplete(next.join(''));
  };
  const onKey = (at: number, event: KeyboardEvent) => {
    if (event.key === 'Backspace' && !digits[at] && at > 0) {
      event.preventDefault();
      onChange(digits.map((d, i) => (i === at - 1 ? '' : d)));
      boxes.current[at - 1]?.focus();
    }
    if (event.key === 'ArrowLeft') boxes.current[at - 1]?.focus();
    if (event.key === 'ArrowRight') boxes.current[at + 1]?.focus();
  };
  const box = (i: number) => (
    <input
      key={i}
      ref={(el) => { boxes.current[i] = el; }}
      className={`otp__digit${digits[i] ? ' is-filled' : ''}`}
      type="text"
      inputMode="numeric"
      autoComplete={i === 0 ? 'one-time-code' : 'off'}
      aria-label={`Digit ${i + 1}`}
      value={digits[i]}
      onChange={(e) => fill(i, e.target.value.length > 1 && digits[i] ? e.target.value.replace(digits[i], '') || e.target.value.slice(-1) : e.target.value)}
      onPaste={(e: ClipboardEvent) => { e.preventDefault(); fill(i, e.clipboardData.getData('text')); }}
      onKeyDown={(e) => onKey(i, e)}
    />
  );
  return (
    <div className={`otp${bad ? ' has-error' : ''}`} role="group" aria-label="6-digit verification code">
      {[0, 1, 2].map(box)}
      <span className="otp__sep" aria-hidden="true" />
      {[3, 4, 5].map(box)}
    </div>
  );
}
