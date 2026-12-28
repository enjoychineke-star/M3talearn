import { useState } from 'react';
import { api, messageOf } from '../lib/api';
import { useSession, useUser } from '../lib/session';
import type { Level } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { LevelPicker } from '../ui/LevelPicker';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

export function ClassForm() {
  const user = useUser();
  const { signedIn } = useSession();
  const toast = useToast();
  const [level, setLevel] = useState<Level | null>(user.level);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!level) return;
    setBusy(true);
    try {
      await api('PUT', '/me/level', { level });
      signedIn({ ...user, level });
      toast('Class saved.');
    } catch (error) {
      toast(messageOf(error));
    }
    setBusy(false);
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <LevelPicker value={level} onChange={setLevel} />
      <button type="submit" className="btn btn--primary" disabled={busy || !level || level === user.level}>Save class</button>
    </form>
  );
}

export function Settings() {
  useTitle('Settings');
  const user = useUser();
  return (
    <Main className="plain" labelledBy="settings-title">
      <h1 id="settings-title" tabIndex={-1}>Settings</h1>
      <p className="plain__sub">Signed in as {user.email}</p>
      {user.role === 'student' && <section className="card" aria-label="Class"><ClassForm /></section>}
    </Main>
  );
}
