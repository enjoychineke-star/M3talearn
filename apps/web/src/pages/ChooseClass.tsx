import { ClassForm } from './Settings';
import { Main } from '../ui/Shell';
import { useTitle } from '../lib/useTitle';

/** Shown to a student whose account has no class yet, before anything that depends on it. */
export function ChooseClass() {
  useTitle('Choose your class');
  return (
    <Main className="plain" labelledBy="class-title">
      <h1 id="class-title" tabIndex={-1}>Which class are you in?</h1>
      <p className="plain__sub">We use it to show the right topics. You can change it later in Settings.</p>
      <section className="card"><ClassForm /></section>
    </Main>
  );
}
