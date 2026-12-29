import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { useSession } from '../lib/session';
import type { Level, SignIn } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { Alert, EMAIL, Field, Submit, withWait } from '../ui/Form';
import { Icon } from '../ui/Icon';
import { LevelPicker } from '../ui/LevelPicker';
import { Panel } from './AuthLayout';

export const MIN_PASSWORD = 10;

export function SignUp() {
  const from = useLocation().state as unknown;
  useTitle('Create your account');
  const { signedIn } = useSession();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [level, setLevel] = useState<Level | null>(null);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problems = {
      ...(name.trim().length >= 2 ? {} : { name: 'Enter your name.' }),
      ...(EMAIL.test(email.trim()) ? {} : { email: 'Enter your email, like you@school.edu.' }),
      ...(level ? {} : { level: 'Choose your class.' }),
      ...(password.length >= MIN_PASSWORD ? {} : { password: `Use at least ${MIN_PASSWORD} characters.` }),
    };
    setErrors(problems);
    setAlert(null);
    if (Object.keys(problems).length > 0) return;
    setBusy(true);
    try {
      const result = await api<SignIn>('POST', '/auth/register', { name: name.trim(), email: email.trim(), password, level });
      if (result.status === 'authenticated') return signedIn(result.user);
    } catch (error) {
      if (error instanceof ApiError) setErrors(error.fields);
      setAlert(withWait(messageOf(error), error instanceof ApiError ? error.retryAfterSec : 0));
    }
    setBusy(false);
  };

  return (
    <Panel>
      <Link className="back-link" to="/login" state={from}><Icon name="i-arrow-left" /> Back to sign in</Link>
      <header className="panel__head">
        <h1 tabIndex={-1}>Create your account</h1>
        <p>Pick your class and we'll show you the right topics.</p>
      </header>
      <Alert>{alert}</Alert>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <Field label="Full name" icon="i-star" name="name" autoComplete="name" maxLength={80} placeholder="Ada Okafor" value={name} onChange={setName} error={errors['name']} />
        <Field label="Email" icon="i-mail" type="email" name="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} placeholder="you@school.edu" value={email} onChange={setEmail} error={errors['email']} />
        <LevelPicker value={level} onChange={setLevel} error={errors['level']} />
        <Field label="Password" icon="i-lock" type="password" name="password" autoComplete="new-password" maxLength={128} placeholder="Choose a password" value={password} onChange={setPassword} error={errors['password']} hint={`At least ${MIN_PASSWORD} characters.`} />
        <Submit busy={busy}>Create account</Submit>
      </form>
    </Panel>
  );
}
