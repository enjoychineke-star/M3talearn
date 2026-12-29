import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, messageOf } from '../lib/api';
import { useTitle } from '../lib/useTitle';
import { Alert, EMAIL, Field, Submit } from '../ui/Form';
import { Icon } from '../ui/Icon';
import { Panel } from './AuthLayout';

const RESEND_SECONDS = 45;

export function Forgot() {
  useTitle('Reset password');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string>();
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [sending, setSending] = useState(true);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  const send = async (address: string) => {
    setBusy(true);
    setAlert(null);
    try {
      const answer = await api<{ sending?: boolean }>('POST', '/auth/password/forgot', { email: address });
      setSending(answer.sending !== false);
      setSentTo(address);
      setWait(RESEND_SECONDS);
    } catch (problem) {
      setAlert(messageOf(problem));
    }
    setBusy(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const ok = EMAIL.test(email.trim());
    setError(ok ? undefined : 'Enter your email, like you@school.edu.');
    if (ok) void send(email.trim());
  };

  if (sentTo) {
    return (
      <Panel key="sent">
        <div className="status-ico status-ico--mail" aria-hidden="true"><Icon name="i-mail" /></div>
        <header className="panel__head">
          <h1 tabIndex={-1}>{sending ? 'Check your inbox' : 'Email is not set up yet'}</h1>
          {sending
            ? <p>If an account exists for <strong>{sentTo}</strong>, a reset link is on its way. It expires in 30 minutes. Check your spam folder if you can't see it.</p>
            : <p>This copy of M3taLearn can't send email yet. If an account exists for <strong>{sentTo}</strong>, its reset link is printed in the terminal where M3taLearn is running. To send real emails, run <code>npm run email</code> there.</p>}
        </header>
        <Alert>{alert}</Alert>
        <button type="button" className="btn btn--secondary btn--block" disabled={busy || wait > 0} onClick={() => void send(sentTo)}>
          {wait > 0 ? `Send it again in ${wait}s` : 'Send it again'}
        </button>
        <Link className="btn btn--ghost btn--block" to="/login">Back to sign in</Link>
      </Panel>
    );
  }
  return (
    <Panel key="ask">
      <Link className="back-link" to="/login"><Icon name="i-arrow-left" /> Back to sign in</Link>
      <header className="panel__head">
        <h1 tabIndex={-1}>Reset your password</h1>
        <p>Enter the email you signed up with and we'll send you a link to choose a new password.</p>
      </header>
      <Alert>{alert}</Alert>
      <form onSubmit={submit} noValidate>
        <Field label="Email" icon="i-mail" type="email" name="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} placeholder="you@school.edu" value={email} onChange={setEmail} error={error} />
        <Submit busy={busy}>Send reset link</Submit>
      </form>
    </Panel>
  );
}
