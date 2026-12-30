import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, messageOf } from '../lib/api';
import { count } from '../lib/format';
import { useUser } from '../lib/session';
import type { CourseFit, Guidance as Path, PathFinder, StreamFit, Track } from '../lib/types';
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
const STREAM_NAMES: Readonly<Record<Track, string>> = { science: 'Science', arts: 'Arts', commercial: 'Commercial' };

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

/** What the marks and the dream say together, and what to do about it. */
function Advice({ finder, open }: { finder: PathFinder; open: boolean }) {
  const { advice, test } = finder;
  return (
    <section className="acard" aria-labelledby="advice-title">
      <div className="acard__head"><div><h2 id="advice-title">{advice.title}</h2><p className="acard__sub">{advice.text}</p></div></div>
      {test && <ul className="needs path__gap" aria-label="My Path Finder results">{(Object.keys(STREAM_NAMES) as Track[]).map((t) => <li key={t}><span>{STREAM_NAMES[t]}</span><span className="fit__bar" aria-hidden="true"><span style={{ width: `${test.scores[t]}%` }} /></span><strong>{test.scores[t]}%</strong></li>)}</ul>}
      <ol className="steps">{advice.steps.map((s) => <li key={s}><span>{s}</span></li>)}</ol>
      {advice.near.length > 0 && <p className="path__empty path__gap">Close to your dream, and open to your strongest stream: {advice.near.join(', ')}.</p>}
      {open && <div className="actions"><Link className={`btn btn--sm ${test ? 'btn--secondary' : 'btn--primary'}`} to="/path/finder"><span className="btn__label">{test ? 'Take the Path Finder again' : 'Take the Path Finder'}</span></Link></div>}
    </section>
  );
}

function Dream({ finder, busy, onSave }: { finder: PathFinder; busy: boolean; onSave: (body: { dream: string | null; goal: string }) => void }) {
  const [dream, setDream] = useState(finder.dream?.id ?? '');
  const [goal, setGoal] = useState(finder.goal);
  const fields = [...new Set(finder.dreams.map((d) => d.field))];
  const now = finder.dream;
  return (
    <section className="acard" aria-labelledby="dream-title">
      <div className="acard__head"><div><h2 id="dream-title">My dream</h2><p className="acard__sub">What do you want to study or become? You can change it any time.</p></div></div>
      <form className="goals" onSubmit={(e: FormEvent) => { e.preventDefault(); onSave({ dream: dream || null, goal }); }}>
        <div className="field goals__dream"><label htmlFor="dream">I want to study</label>
          <select id="dream" value={dream} onChange={(e) => setDream(e.target.value)}>
            <option value="">Not sure yet</option>
            {fields.map((f) => <optgroup key={f} label={f}>{finder.dreams.filter((d) => d.field === f).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>)}
          </select>
        </div>
        <div className="field goals__wide"><label htmlFor="goal">My goal, and why it matters to me</label><input id="goal" type="text" maxLength={200} autoComplete="off" value={goal} onChange={(e) => setGoal(e.target.value)} /></div>
        <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">Save my dream</span></button>
      </form>
      {now && (
        <>
          <p className="path__empty path__gap"><strong>{now.name}</strong> leads to: {now.work}. {now.streams.length > 0 ? `Stream: ${now.streams.map((t) => STREAM_NAMES[t]).join(' or ')}.` : ''}</p>
          <h3 className="path__sub">Subjects to be strong in now</h3>
          <ul className="needs">
            {now.foundation.map((f) => <li key={f.subject}><span>{f.subject}<small>{f.subject === 'English Language' ? 'For every course' : `For ${f.leadsTo.join(', ')}`}</small></span><strong>{f.score === null ? 'No quiz yet' : f.score >= finder.aim ? `${f.score}%, on track` : `${f.score}%, aim for ${finder.aim}%`}</strong></li>)}
          </ul>
          <div className="actions path__gap"><Link className="btn btn--secondary btn--sm" to="/quiz"><span className="btn__label">Take a quiz</span></Link></div>
        </>
      )}
    </section>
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

  const save = async (what: 'interests' | 'track' | 'courses' | 'dream', body: unknown) => {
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
          <p>{senior ? 'Find courses that suit you, and the JAMB subjects each one needs.' : 'Find out which stream suits you before senior secondary.'} The match comes from your {senior ? 'quiz results and what you say you enjoy' : 'marks, what you enjoy and your dream'}. You decide.</p>
        </div>
        {error ? <Notice onRetry={() => void reload()}>{error.message}</Notice> : !path ? <p className="status" role="status">Loading your path…</p> : (
          <div className="path__body">
            {path.finder && <Advice finder={path.finder} open={level === 'jss3'} />}
            {path.finder && <Dream finder={path.finder} busy={busy} onSave={(body) => void save('dream', body)} />}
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
                {level === 'ss3' && <div className="actions"><Link className="btn btn--primary btn--sm" to="/exam-year"><span className="btn__label">See my exam year</span></Link><Link className="btn btn--secondary btn--sm" to="/jamb"><span className="btn__label">Practise for JAMB</span></Link></div>}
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
