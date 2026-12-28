import { useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import { api, ApiError, messageOf } from '../lib/api';
import { useSession } from '../lib/session';
import type { SignIn } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { Alert, Field, Submit } from '../ui/Form';
import { Icon } from '../ui/Icon';
import { Panel } from './AuthLayout';

const LENGTH = 6;
const EMPTY: readonly string[] = Array.from({ length: LENGTH }, () => '');

export function TwoFactor({ challenge, email, onBack }: { challenge: { id: string; expiresAt: number }; email: string; onBack: (message?: string) => void }) {
  useTitle('Two-factor authentication');
  const { signedIn } = useSession();
  const [digits, setDigits] = useState(EMPTY);
  const [backup, setBackup] = useState('');
  const [mode, setMode] = useState<'totp' | 'backup'>('totp');
  const [trust, setTrust] = useState(false);
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const boxes = useRef<(HTMLInputElement | null)[]>([]);

  const verify = async (code: string) => {
    if (busy) return;
    if (challenge.expiresAt < Date.now()) return onBack('That took too long. Sign in again.');
    if (mode === 'totp' ? code.length !== LENGTH : code.replace(/[\s-]/g, '').length < 8) {
      setAlert(mode === 'totp' ? `Enter all ${LENGTH} digits.` : 'Enter your 8-character backup code.');
      return;
    }
    setBusy(true);
    setAlert(null);
    try {
      const result = await api<SignIn>('POST', '/auth/2fa/verify', { challengeId: challenge.id, code, kind: mode, trustDevice: trust });
      if (result.status === 'authenticated') return signedIn(result.user);
    } catch (error) {
      if (error instanceof ApiError && error.code !== 'invalid_code' && error.status >= 400 && error.status < 500 && error.status !== 422) return onBack(error.message);
      setAlert(messageOf(error));
      setDigits(EMPTY);
      boxes.current[0]?.focus();
    }
    setBusy(false);
  };

  /** Puts typed or pasted digits in from box `at`, and checks the code once it is complete. */
  const fill = (at: number, text: string) => {
    const chars = text.replace(/\D/g, '').slice(0, LENGTH - at).split('');
    const next = digits.map((d, i) => (i === at && chars.length === 0 ? '' : (chars[i - at] ?? d)));
    setDigits(next);
    if (chars.length > 0) boxes.current[Math.min(at + chars.length, LENGTH - 1)]?.focus();
    if (chars.length > 0 && next.every(Boolean)) void verify(next.join(''));
  };
  const onKey = (at: number, event: KeyboardEvent) => {
    if (event.key === 'Backspace' && !digits[at] && at > 0) {
      event.preventDefault();
      setDigits(digits.map((d, i) => (i === at - 1 ? '' : d)));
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
    <Panel>
      <button type="button" className="link link--btn back-link" onClick={() => onBack()}><Icon name="i-arrow-left" /> Use a different account</button>
      <div className="status-ico" aria-hidden="true"><Icon name="i-shield" /></div>
      <header className="panel__head">
        <h1 tabIndex={-1}>Two-factor authentication</h1>
        <p>{mode === 'totp' ? 'Enter the 6-digit code from your authenticator app' : 'Enter one of your saved backup codes'} to finish signing in as <strong>{email}</strong>.</p>
      </header>
      <Alert>{alert}</Alert>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void verify(mode === 'totp' ? digits.join('') : backup.trim()); }} noValidate>
        {mode === 'totp' ? (
          <div className={`otp${alert ? ' has-error' : ''}`} role="group" aria-label="6-digit verification code">
            {[0, 1, 2].map(box)}
            <span className="otp__sep" aria-hidden="true" />
            {[3, 4, 5].map(box)}
          </div>
        ) : (
          <Field label="Backup code" icon="i-lock" className="mono" type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={12} placeholder="XXXX-XXXX" value={backup} onChange={setBackup} hint="Each backup code works once. You got them when you turned on two-factor." />
        )}
        <label className="check check--block">
          <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
          <span className="check__box" aria-hidden="true" />
          <span>Trust this device for 30 days</span>
        </label>
        <Submit busy={busy}>Verify and sign in</Submit>
        <button type="button" className="btn btn--ghost btn--block" onClick={() => { setMode(mode === 'totp' ? 'backup' : 'totp'); setAlert(null); }}>
          {mode === 'totp' ? 'Use a backup code instead' : 'Use your authenticator app instead'}
        </button>
      </form>
    </Panel>
  );
}
