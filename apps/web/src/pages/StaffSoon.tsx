import { useTitle } from '../lib/useTitle';
import { Main } from '../ui/Shell';

/** Teachers and admins, until their pages are rebuilt. */
export function StaffSoon() {
  useTitle('Coming next');
  return (
    <Main className="plain" labelledBy="staff-title">
      <h1 id="staff-title" tabIndex={-1}>Your pages are being rebuilt</h1>
      <p className="plain__sub">You are signed in. Teacher and admin tools are not in the new website yet.</p>
    </Main>
  );
}
