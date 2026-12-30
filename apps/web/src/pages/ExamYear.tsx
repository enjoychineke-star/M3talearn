import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, messageOf } from '../lib/api';
import { count } from '../lib/format';
import type { ExamYear as Year } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import guidanceCss from '../styles/guidance.css?url';
import studykitCss from '../styles/studykit.css?url';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const daysTo = (day: string, today: string): number => Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
const fullDate = (day: string): string => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(day));

function Countdown({ exam, day, today }: { exam: string; day: string | null; today: string }) {
  if (!day) return <li><span>{exam}</span><strong>No date yet</strong><small>Add it below when your school tells you.</small></li>;
  const days = daysTo(day, today);
  return <li><span>{exam}</span><strong>{days > 0 ? `${count(days, 'day')} to go` : days === 0 ? 'Today. You can do it!' : 'Started'}</strong><small>{fullDate(day)}</small></li>;
}

function Target({ target, jamb }: { target: number | null; jamb: Year['jamb'] }) {
  const note = !jamb ? 'Take a JAMB paper to see where you stand.' : target === null ? `Best paper so far: ${jamb.best} of 400.` : jamb.last >= target ? `Your last paper was ${jamb.last}. You are there. Keep it up.` : `Your last paper was ${jamb.last}. ${target - jamb.last} more to go.`;
  return <li><span>JAMB target</span><strong>{target === null ? 'No target yet' : `${target} of 400`}</strong><small>{note}</small></li>;
}

function Goals({ year, busy, onSave }: { year: Year; busy: boolean; onSave: (goals: Year['goals']) => void }) {
  const [waec, setWaec] = useState(year.goals.waecOn ?? '');
  const [jamb, setJamb] = useState(year.goals.jambOn ?? '');
  const [target, setTarget] = useState(year.goals.jambTarget === null ? '' : String(year.goals.jambTarget));
  const [error, setError] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const goal = target.trim() === '' ? null : Number(target);
    if (goal !== null && !(Number.isInteger(goal) && goal >= 100 && goal <= 400)) return setError('Enter a target from 100 to 400.');
    setError('');
    onSave({ waecOn: waec || null, jambOn: jamb || null, jambTarget: goal });
  };
  return (
    <form className="goals" onSubmit={submit} noValidate aria-label="My dates and target">
      <div className="field"><label htmlFor="waec-on">My first WAEC paper</label><input id="waec-on" type="date" value={waec} onChange={(e) => setWaec(e.target.value)} /></div>
      <div className="field"><label htmlFor="jamb-on">My JAMB date</label><input id="jamb-on" type="date" value={jamb} onChange={(e) => setJamb(e.target.value)} /></div>
      <div className="field"><label htmlFor="jamb-target">My JAMB target</label><input id="jamb-target" type="text" inputMode="numeric" autoComplete="off" value={target} aria-invalid={error !== ''} aria-describedby="target-error" onChange={(e) => { setTarget(e.target.value); setError(''); }} /></div>
      <button type="submit" className="btn btn--secondary" disabled={busy}><span className="btn__label">Save</span></button>
      <p className="field__error goals__error" id="target-error" role="alert">{error}</p>
    </form>
  );
}

const paper = (subject: string): string => `/waec?subject=${encodeURIComponent(subject)}`;

/** SS 3: the days left, a grade for each subject so far, and whether they are enough for the courses the student wants. */
export function ExamYear() {
  useTitle('My exam year');
  const toast = useToast();
  const { data, error, reload } = useLoad<Year>('/guidance/exam-year');
  const [saved, setSaved] = useState<Year | null>(null);
  const [busy, setBusy] = useState(false);
  const year = saved ?? data;
  const save = async (goals: Year['goals']) => {
    setBusy(true);
    try {
      setSaved(await api<Year>('PUT', '/guidance/exam-year', goals));
      toast('Saved.');
    } catch (failure) {
      toast(messageOf(failure));
    }
    setBusy(false);
  };
  return (
    <PageStyles sheets={[studykitCss, guidanceCss]}>
      <Main className="path" labelledBy="year-title">
        <div className="path__head">
          <h1 id="year-title" tabIndex={-1}>My exam year</h1>
          <p>The days you have left, the grades you are getting in practice, and what your courses need.</p>
        </div>
        {error ? <Notice onRetry={() => void reload()}>{error.message}</Notice> : !year ? <p className="status" role="status">Loading your exam year…</p> : (
          <div className="path__body">
            <section className="acard" aria-labelledby="time-title">
              <div className="acard__head"><h2 id="time-title">Time left</h2></div>
              <ul className="counts">
                <Countdown exam="WAEC" day={year.goals.waecOn} today={year.today} />
                <Countdown exam="JAMB" day={year.goals.jambOn} today={year.today} />
                <Target target={year.goals.jambTarget} jamb={year.jamb} />
              </ul>
              <Goals year={year} busy={busy} onSave={(goals) => void save(goals)} />
            </section>
            <section className="acard" aria-labelledby="next-title">
              <div className="acard__head"><div><h2 id="next-title">Practise these next</h2><p className="acard__sub">Subjects your courses need come first, then your lowest marks.</p></div></div>
              <ol className="steps">{year.next.map((s) => <li key={s}><span>{s}</span><Link className="btn btn--primary btn--sm" to={paper(s)} aria-label={`Take a WAEC paper in ${s}`}><span className="btn__label">Take a paper</span></Link></li>)}</ol>
              <div className="actions"><Link className="btn btn--ghost btn--sm" to="/jamb"><span className="btn__label">JAMB practice</span></Link><Link className="btn btn--ghost btn--sm" to="/plan"><span className="btn__label">My study plan</span></Link></div>
            </section>
            <section className="acard" aria-labelledby="needs-title">
              <div className="acard__head"><div><h2 id="needs-title">What my courses need</h2><p className="acard__sub">Most courses ask for {year.creditsNeeded} credits (C6 or better), with English Language, Mathematics and the course’s own subjects among them.</p></div></div>
              {year.courses.length === 0 ? <p className="empty">You have no courses on your list yet. <Link to="/path">Choose up to three in My path</Link>.</p> : (
                <ul className="routes">
                  {year.courses.map((c) => (
                    <li key={c.id} className="route">
                      <div className="route__head"><h3>{c.name}</h3></div>
                      <p>{c.ready ? 'Your practice grades are enough today.' : `${c.subjects.filter((s) => s.credit).length} of ${c.subjects.length} subjects at credit so far.`}</p>
                      <ul className="needs">{c.subjects.map((s) => <li key={s.subject}><span>{s.subject}</span><strong>{s.grade === null ? 'No paper yet' : `${s.grade}, ${s.credit ? 'credit' : 'not yet a credit'}`}</strong></li>)}</ul>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="acard" aria-labelledby="grades-title">
              <div className="acard__head"><div><h2 id="grades-title">My practice grades</h2><p className="acard__sub">{count(year.credits, 'credit')} so far. Each grade is from your newest WAEC paper.</p></div></div>
              {!year.track && <p className="path__empty path__gap"><Link to="/path">Choose your stream in My path</Link> to see only the subjects you take.</p>}
              <ul className="needs needs--wide">
                {year.subjects.map((s) => (
                  <li key={s.subject}><span>{s.subject}<small>{s.grade !== null ? `${s.score}% · ${count(s.papers, 'paper')}` : s.quiz !== null ? `Quizzes: ${s.quiz}%` : 'Nothing yet'}</small></span><strong>{s.grade ?? 'No paper yet'}</strong><Link className="btn btn--ghost btn--sm" to={paper(s.subject)} aria-label={`Take a WAEC paper in ${s.subject}`}><span className="btn__label">Take a paper</span></Link></li>
                ))}
              </ul>
            </section>
            <p className="path__note">The grades are estimates from multiple-choice practice. WAEC also marks theory and practical work, and sets its own grade marks each year. Check what your university asks for in the current JAMB brochure.</p>
          </div>
        )}
      </Main>
    </PageStyles>
  );
}
