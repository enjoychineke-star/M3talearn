import { useState, type FormEvent } from 'react';
import { api, messageOf } from '../lib/api';
import { useSession, useUser } from '../lib/session';
import type { Level, Track } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import { Alert, Submit } from '../ui/Form';
import { Icon } from '../ui/Icon';
import { LevelPicker } from '../ui/LevelPicker';
import { Panel } from './AuthLayout';

export const TRACK_NAMES: Readonly<Record<Track, string>> = { science: 'Science', arts: 'Arts', commercial: 'Commercial' };

/** The welcome form: asked once, after sign-in, before anything that depends on the class. */
export function ChooseClass() {
  useTitle('Tell us your class');
  const user = useUser();
  const { signedIn } = useSession();
  const [level, setLevel] = useState<Level | null>(null);
  const [track, setTrack] = useState<Track | 'later'>('later');
  const [alert, setAlert] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const senior = level?.startsWith('ss') ?? false;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!level) return setError('Choose your class.');
    setBusy(true);
    setAlert(null);
    try {
      await api('PUT', '/me/level', { level });
      // The class is what matters here. A stream that did not save can be chosen again in My path.
      if (senior && track !== 'later') await api('PUT', '/guidance/track', { track }).catch(() => undefined);
      return signedIn({ ...user, level });
    } catch (failure) {
      setAlert(messageOf(failure));
    }
    setBusy(false);
  };

  return (
    <Panel>
      <div className="status-ico" aria-hidden="true"><Icon name="i-cap" /></div>
      <header className="panel__head">
        <h1 tabIndex={-1}>Welcome, {user.name.split(' ')[0]}</h1>
        <p>Which class are you in? We use it to show you the right topics. You can change it later in Settings.</p>
      </header>
      <Alert>{alert}</Alert>
      <form onSubmit={(e) => void save(e)} noValidate>
        <LevelPicker value={level} onChange={(l) => { setLevel(l); setError(undefined); }} error={error} />
        {senior && (
          <fieldset className="levels">
            <legend>Your stream</legend>
            <div className="levels__grid levels__grid--two">
              {([...Object.entries(TRACK_NAMES), ['later', 'Not sure yet']] as [Track | 'later', string][]).map(([id, name]) => (
                <label key={id} className="level-pick"><input type="radio" name="track" checked={track === id} onChange={() => setTrack(id)} /><span>{name}</span></label>
              ))}
            </div>
          </fieldset>
        )}
        <Submit busy={busy}>Start learning</Submit>
      </form>
    </Panel>
  );
}
