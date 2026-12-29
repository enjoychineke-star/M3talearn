import { useState } from 'react';
import { Link } from 'react-router';
import { api, messageOf } from '../lib/api';
import { useSession, useUser } from '../lib/session';
import { LEVEL_NAMES, type Level } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import settingsCss from '../styles/settings.css?url';
import tutorCss from '../styles/tutor.css?url';
import { Appearance } from '../ui/Appearance';
import { LevelPicker } from '../ui/LevelPicker';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

function ClassForm() {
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
    <PageStyles sheets={[tutorCss, settingsCss]}>
      <Main className="plain" labelledBy="settings-title">
        <h1 id="settings-title" tabIndex={-1}>Settings</h1>
        <p className="plain__sub">Signed in as {user.email}{user.emailVerified === false && <>. This address is not confirmed yet. <Link className="link" to="/verify">Confirm it now</Link></>}</p>
        {user.role === 'student' && (
          <section className="card" aria-labelledby="class-title">
            <h2 id="class-title">Your class{user.level ? `: ${LEVEL_NAMES[user.level]}` : ''}</h2>
            <p className="look__note">Change it when you move up. Your results are kept.</p>
            <ClassForm />
          </section>
        )}
        <Appearance />
      </Main>
    </PageStyles>
  );
}
