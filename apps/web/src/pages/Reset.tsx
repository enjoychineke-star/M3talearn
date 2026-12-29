import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, messageOf } from '../lib/api';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/useTitle';
import { Alert, Field, Submit } from '../ui/Form';
import { Panel } from './AuthLayout';
import { MIN_PASSWORD } from './SignUp';

/** Opened from the e-mail as /reset#token=…. The part after # never reaches a server or its logs. */
export function Reset() {
  useTitle('Choose a new password');
  const { reload } = useSession();
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  /** A teacher whose account was made for them is choosing their first password. */
  const [first] = useState(() => new URLSearchParams(window.location.hash.slice(1)).has('new'));
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  // Take the token out of the address bar and the history.
  useEffect(() => window.history.replaceState(window.history.state, '', window.location.pathname), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = password.length >= MIN_PASSWORD;
    setError(ok ? undefined : `Use at least ${MIN_PASSWORD} characters.`);
    if (!ok) return;
    setBusy(true);
    setAlert(null);
    try {
      await api('POST', '/auth/password/reset', { token, password });
      setDone(true);
      void reload(); // every session was ended, including one in this browser
    } catch (problem) {
      setAlert(messageOf(problem));
    }
    setBusy(false);
  };

  if (done || !token) {
    return (
      <Panel key="end">
        <header className="panel__head">
          <h1 tabIndex={-1}>{done ? (first ? 'You’re all set' : 'Password changed') : 'This link is not complete'}</h1>
          <p>{done ? (first ? 'Your account is ready. Sign in with your email and new password.' : 'You were signed out everywhere. Sign in with your new password.') : 'Open the link from your email again, or ask for a new one.'}</p>
        </header>
        <Link className="btn btn--primary btn--block" to={done ? '/login' : '/forgot'}>{done ? 'Sign in' : 'Ask for a new link'}</Link>
      </Panel>
    );
  }
  return (
    <Panel key="form">
      <header className="panel__head">
        <h1 tabIndex={-1}>{first ? 'Welcome to M3taLearn' : 'Choose a new password'}</h1>
        <p>{first ? 'Choose a password for your teacher account.' : "You'll be signed out on every device."}</p>
      </header>
      <Alert>{alert}</Alert>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <Field label="New password" icon="i-lock" type="password" name="password" autoComplete="new-password" maxLength={128} placeholder="Choose a password" value={password} onChange={setPassword} error={error} hint={`At least ${MIN_PASSWORD} characters.`} />
        <Submit busy={busy}>{first ? 'Save password' : 'Change password'}</Submit>
      </form>
    </Panel>
  );
}
