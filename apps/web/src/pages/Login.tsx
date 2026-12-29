import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { useSession } from '../lib/session';
import { localStore } from '../lib/store';
import type { SignIn } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { Alert, EMAIL, Field, Submit, withWait } from '../ui/Form';
import { Panel } from './AuthLayout';
import { TwoFactor } from './TwoFactor';

const REMEMBERED = 'm3ta.auth.email';

export function Login() {
  const from = useLocation().state as unknown;
  useTitle('Sign in');
  const { signedIn } = useSession();
  const [email, setEmail] = useState(() => localStore.get(REMEMBERED) ?? '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(() => localStore.get(REMEMBERED) !== null);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<{ id: string; expiresAt: number } | null>(null);

  if (challenge) {
    return <TwoFactor challenge={challenge} email={email} onBack={(message) => { setChallenge(null); setPassword(''); setAlert(message ?? null); }} />;
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problems = {
      ...(EMAIL.test(email.trim()) ? {} : { email: 'Enter your email, like you@school.edu.' }),
      ...(password ? {} : { password: 'Enter your password.' }),
    };
    setErrors(problems);
    setAlert(null);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      const result = await api<SignIn>('POST', '/auth/login', { email: email.trim(), password, remember });
      localStore.set(REMEMBERED, remember ? email.trim() : null);
      if (result.status === 'authenticated') return signedIn(result.user);
      setChallenge({ id: result.challengeId, expiresAt: Date.now() + result.expiresInSec * 1000 });
    } catch (error) {
      setAlert(withWait(messageOf(error), error instanceof ApiError ? error.retryAfterSec : 0));
    }
    setBusy(false);
  };

  return (
    <Panel>
      <header className="panel__head">
        <h1 tabIndex={-1}>Welcome back</h1>
        <p>Sign in to pick up where you left off.</p>
      </header>
      <Alert>{alert}</Alert>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <Field label="Email" icon="i-mail" type="email" name="email" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={254} placeholder="you@school.edu" value={email} onChange={setEmail} error={errors.email} />
        <Field label="Password" icon="i-lock" type="password" name="password" autoComplete="current-password" maxLength={128} placeholder="Your password" value={password} onChange={setPassword} error={errors.password} />
        <div className="row">
          <label className="check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span className="check__box" aria-hidden="true" />
            <span>Remember me</span>
          </label>
          <Link className="link" to="/forgot">Forgot password?</Link>
        </div>
        <Submit busy={busy}>Sign in</Submit>
      </form>
      <div className="divider" role="separator"><span>new to M3taLearn?</span></div>
      <Link className="btn btn--secondary btn--block" to="/signup" state={from}>Create a free account</Link>
    </Panel>
  );
}
