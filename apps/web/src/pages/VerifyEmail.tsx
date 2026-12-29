import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, messageOf } from '../lib/api';
import { useSession, useUser } from '../lib/session';
import { useTitle } from '../lib/useTitle';
import { CODE_LENGTH, CodeBoxes, NO_DIGITS } from '../ui/CodeBoxes';
import { Alert, Submit, withWait } from '../ui/Form';
import { Icon } from '../ui/Icon';
import { useToast } from '../ui/Toasts';
import { Panel } from './AuthLayout';

const WAIT_SECONDS = 45;

/** Asks for the 6-digit code sent to a new account's address. `onSkip` is given only when the server lets people carry on without it. */
export function VerifyEmail({ onSkip }: { onSkip: (() => void) | null }) {
  useTitle('Confirm your email');
  const user = useUser();
  const { signedIn, signOut } = useSession();
  const toast = useToast();
  const [digits, setDigits] = useState(NO_DIGITS);
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(WAIT_SECONDS);
  const waiting = wait > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setWait((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const verify = async (code: string) => {
    if (busy) return;
    if (code.length !== CODE_LENGTH) return setAlert(`Enter all ${CODE_LENGTH} digits.`);
    setBusy(true);
    setAlert(null);
    try {
      await api('POST', '/auth/email/verify', { code });
      toast('Email confirmed.');
      return signedIn({ ...user, emailVerified: true });
    } catch (error) {
      setAlert(withWait(messageOf(error), error instanceof ApiError ? error.retryAfterSec : 0));
      setDigits(NO_DIGITS);
    }
    setBusy(false);
  };
  const resend = async () => {
    setAlert(null);
    try {
      await api('POST', '/auth/email/resend');
      setWait(WAIT_SECONDS);
      toast(user.emailRequired === false ? 'A new code is in the terminal.' : 'We sent a new code.');
    } catch (error) {
      if (error instanceof ApiError && error.retryAfterSec > 0) setWait(error.retryAfterSec);
      setAlert(messageOf(error));
    }
  };

  return (
    <Panel>
      <div className="status-ico status-ico--mail" aria-hidden="true"><Icon name="i-mail" /></div>
      <header className="panel__head">
        <h1 tabIndex={-1}>Confirm your email</h1>
        {user.emailRequired === false
          ? <p>This copy of M3taLearn can't send email yet. The 6-digit code for <strong>{user.email}</strong> is printed in the terminal where M3taLearn is running.</p>
          : <p>We sent a 6-digit code to <strong>{user.email}</strong>. It works for 30 minutes. Check your spam folder if you can't see it.</p>}
      </header>
      <Alert>{alert}</Alert>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void verify(digits.join('')); }} noValidate>
        <CodeBoxes digits={digits} bad={alert !== null} onChange={setDigits} onComplete={(code) => void verify(code)} />
        <Submit busy={busy}>Confirm email</Submit>
        <button type="button" className="btn btn--ghost btn--block" disabled={waiting} onClick={() => void resend()}>{waiting ? `Send a new code in ${wait}s` : 'Send a new code'}</button>
        {onSkip && <button type="button" className="btn btn--ghost btn--block" onClick={onSkip}>Do this later</button>}
      </form>
      <p className="panel__alt">Wrong address? <button type="button" className="link link--btn" onClick={() => void signOut().catch((e: unknown) => toast(messageOf(e)))}>Use a different account</button></p>
    </Panel>
  );
}
