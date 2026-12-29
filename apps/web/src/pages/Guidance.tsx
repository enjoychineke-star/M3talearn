import { useState } from 'react';
import { Link } from 'react-router';
import { api, messageOf } from '../lib/api';
import { count } from '../lib/format';
import { useUser } from '../lib/session';
import type { CourseFit, Guidance as Path, StreamFit, Track } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import guidanceCss from '../styles/guidance.css?url';
import studykitCss from '../styles/studykit.css?url';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const FEELINGS = ['Not me', 'A little', 'Very much'] as const;
const FIRST = 6;

function Fit({ value }: { value: number | null }) {
  if (value === null) return <span className="fit fit--none">Not known yet</span>;
  return <span className="fit"><span className="fit__bar" aria-hidden="true"><span style={{ width: `${value}%` }} /></span><strong>{value}% match</strong></span>;
}

const Reasons = ({ items }: { items: readonly string[] }) => (items.length === 0 ? null : <ul className="reasons">{items.map((r) => <li key={r}>{r}</li>)}</ul>);

function Stream({ stream, chosen, canChoose, busy, onChoose }: { stream: StreamFit; chosen: boolean; canChoose: boolean; busy: boolean; onChoose: (track: Track | null) => void }) {
  return (
    <li className={`route${chosen ? ' route--chosen' : ''}`}>
      <div className="route__head"><h3>{stream.name}</h3><Fit value={stream.fit} /></div>
      <p>{stream.about}</p>
      <Reasons items={stream.because} />
      <p className="route__line"><span>Leads to</span>{stream.careers.join(', ')}</p>
      <details><summary>Subjects you would take</summary><p>{stream.subjects.join(', ')}</p></details>
      {canChoose && (
        <button type="button" className={`btn btn--sm ${chosen ? 'btn--secondary' : 'btn--primary'}`} aria-pressed={chosen} disabled={busy} onClick={() => onChoose(chosen ? null : stream.id)}>
          <span className="btn__label">{chosen ? 'Chosen. Undo' : `Choose ${stream.name}`}</span>
        </button>
      )}
    </li>
  );
}

function Course({ course, chosen, full, busy, onToggle }: { course: CourseFit; chosen: boolean; full: boolean; busy: boolean; onToggle: () => void }) {
  return (
    <li className={`route${chosen ? ' route--chosen' : ''}`}>
      <div className="route__head"><div><h3>{course.name}</h3><p className="route__field">{course.field}</p></div><Fit value={course.fit} /></div>
      <p>{course.work}</p>
      <Reasons items={course.because} />
      <p className="route__line"><span>Your JAMB subjects</span>Use of English, {course.subjects.join(', ')}</p>
      <details><summary>What the course asks for</summary><p>Use of English, {course.rule}</p></details>
      {course.missing.length > 0 && <p className="route__warn">Your stream does not usually take {course.missing.join(' or ')}.</p>}
      {course.untested.length > 0 && <p className="route__hint">Take a quiz in {course.untested.slice(0, 2).join(' and ')} to make this match surer.</p>}
      <button type="button" className={`btn btn--sm ${chosen ? 'btn--secondary' : 'btn--primary'}`} aria-pressed={chosen} aria-label={chosen ? `Remove ${course.name} from my list` : `Add ${course.name} to my list`} disabled={busy || (full && !chosen)} onClick={onToggle}><span className="btn__label">{chosen ? 'On my list. Remove' : 'Add to my list'}</span></button>
    </li>
  );
}

/** Helps with two choices: a stream at the end of JSS 3, and courses with their JAMB subjects in senior secondary. */
export function Guidance() {
  useTitle('My path');
  const { level } = useUser();
  const toast = useToast();
  const { data, error, reload } = useLoad<Path>('/guidance');
  const [saved, setSaved] = useState<Path | null>(null);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const [find, setFind] = useState('');
  const path = saved ?? data;

  const save = async (what: 'interests' | 'track' | 'courses', body: unknown) => {
    setBusy(true);
    try {
      setSaved(await api<Path>('PUT', `/guidance/${what}`, body));
    } catch (failure) {
      toast(messageOf(failure));
    }
    setBusy(false);
  };

  const answered = path?.interests.filter((i) => i.answer !== null).length ?? 0;
  const senior = path?.stage === 'senior';
  const canChoose = senior || level === 'jss3';
  const words = find.trim().toLowerCase();
  const courses = path?.courses.filter((c) => `${c.name} ${c.field} ${c.work}`.toLowerCase().includes(words)) ?? [];
  const mine = path?.courses.filter((c) => path.chosen.includes(c.id)) ?? [];
  const known = answered > 0 || (path?.quizzed ?? 0) > 0;

  const streams = path && (
    <section className="acard" aria-labelledby="streams-title">
      <div className="acard__head"><div><h2 id="streams-title">{senior ? 'Your stream' : 'Science, Arts or Commercial'}</h2><p className="acard__sub">{canChoose ? 'Your study plan, quizzes and suggestions follow the stream you choose. You can change it any time.' : 'You choose at the end of JSS 3. Here is how things look so far.'}</p></div></div>
      <ul className="routes">{path.streams.map((s) => <Stream key={s.id} stream={s} chosen={path.track === s.id} canChoose={canChoose} busy={busy} onChoose={(track) => void save('track', { track })} />)}</ul>
    </section>
  );
  return (
    <PageStyles sheets={[studykitCss, guidanceCss]}>
      <Main className="path" labelledBy="path-title">
        <div className="path__head">
          <h1 id="path-title" tabIndex={-1}>My path</h1>
          <p>{senior ? 'Find courses that suit you, and the JAMB subjects each one needs.' : 'Find out which stream suits you before senior secondary.'} The match comes from your quiz results and what you say you enjoy. You decide.</p>
        </div>
        {error ? <Notice onRetry={() => void reload()}>{error.message}</Notice> : !path ? <p className="status" role="status">Loading your path…</p> : (
          <div className="path__body">
            <section className="acard" aria-labelledby="likes-title">
              <div className="acard__head"><div><h2 id="likes-title">What do you enjoy?</h2><p className="acard__sub">{answered} of {path.interests.length} answered{path.quizzed > 0 ? ` · quiz results in ${count(path.quizzed, 'subject')} counted` : ''}</p></div></div>
              <ul className="likes">
                {path.interests.map((i) => (
                  <li key={i.id}>
                    <fieldset>
                      <legend>{i.text}</legend>
                      <div className="likes__row">
                        {FEELINGS.map((label, value) => (
                          <label key={label}><input type="radio" name={`like-${i.id}`} checked={i.answer === value} disabled={busy} onChange={() => void save('interests', { interests: { ...Object.fromEntries(path.interests.flatMap((x) => (x.answer === null ? [] : [[x.id, x.answer]]))), [i.id]: value } })} /><span>{label}</span></label>
                        ))}
                      </div>
                    </fieldset>
                  </li>
                ))}
              </ul>
            </section>
            {!known && <p className="path__empty">Answer a few of these, or <Link to="/quiz">take some quizzes</Link>, and your matches appear below.</p>}
            {!senior && streams}
            {senior && mine.length > 0 && (
              <section className="acard" aria-labelledby="mine-title">
                <div className="acard__head"><h2 id="mine-title">My list</h2></div>
                <ul className="mine">{mine.map((c) => <li key={c.id}><strong>{c.name}</strong><span>Use of English, {c.subjects.join(', ')}</span></li>)}</ul>
                {level === 'ss3' && <div className="actions"><Link className="btn btn--secondary btn--sm" to="/jamb"><span className="btn__label">Practise for JAMB</span></Link></div>}
              </section>
            )}
            {senior && (
              <section className="acard" aria-labelledby="courses-title">
                <div className="acard__head">
                  <div><h2 id="courses-title">Courses for you</h2><p className="acard__sub">Best matches first. Keep up to three on your list.</p></div>
                  <div className="field path__find"><label htmlFor="find-course">Find a course</label><input id="find-course" type="text" autoComplete="off" value={find} onChange={(e) => setFind(e.target.value)} /></div>
                </div>
                {courses.length === 0 && <p className="empty">No course here matches “{find}”.</p>}
                <ul className="routes">
                  {(all || words ? courses : courses.slice(0, FIRST)).map((c) => (
                    <Course key={c.id} course={c} chosen={path.chosen.includes(c.id)} full={path.chosen.length >= 3} busy={busy} onToggle={() => void save('courses', { courses: path.chosen.includes(c.id) ? path.chosen.filter((id) => id !== c.id) : [...path.chosen, c.id] })} />
                  ))}
                </ul>
                {!words && courses.length > FIRST && <button type="button" className="btn btn--ghost" onClick={() => setAll(!all)}><span className="btn__label">{all ? 'Show fewer' : `Show all ${courses.length} courses`}</span></button>}
              </section>
            )}
            {senior && streams}
            <p className="path__note">This is a guide, not a rule. Universities change their requirements, so check the current JAMB brochure for the school you want, and talk it over with a parent, teacher or counsellor.{' '}<Link to={`/tutor?ask=${encodeURIComponent(senior ? 'How do I choose a course and my JAMB subjects?' : 'How do I choose between Science, Arts and Commercial?')}`}>Ask the AI Tutor about it</Link></p>
          </div>
        )}
      </Main>
    </PageStyles>
  );
}
