import { useState, type FormEvent } from 'react';
import { api, ApiError, messageOf } from '../lib/api';
import { useSession } from '../lib/session';
import type { SignIn } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { CODE_LENGTH as LENGTH, CodeBoxes, NO_DIGITS as EMPTY } from '../ui/CodeBoxes';
import { Alert, Field, Submit } from '../ui/Form';
import { Icon } from '../ui/Icon';
import { Panel } from './AuthLayout';

export function TwoFactor({ challenge, email, onBack }: { challenge: { id: string; expiresAt: number }; email: string; onBack: (message?: string) => void }) {
  useTitle('Two-factor authentication');
  const { signedIn } = useSession();
  const [digits, setDigits] = useState(EMPTY);
  const [backup, setBackup] = useState('');
  const [mode, setMode] = useState<'totp' | 'backup'>('totp');
  const [trust, setTrust] = useState(false);
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    }
    setBusy(false);
  };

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
          <CodeBoxes digits={digits} bad={alert !== null} onChange={setDigits} onComplete={(code) => void verify(code)} />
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
