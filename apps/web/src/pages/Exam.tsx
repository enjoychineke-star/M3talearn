import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { count, when } from '../lib/format';
import type { ExamOverview, ExamReview, Paper, PaperKind } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import examCss from '../styles/exam.css?url';
import mathCss from '../styles/math.css?url';
import quizCss from '../styles/quiz.css?url';
import { Icon } from '../ui/Icon';
import { MathText } from '../ui/MathText';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const LETTERS = ['A', 'B', 'C', 'D'];
const clock = (seconds: number): string => {
  const s = Math.max(0, seconds);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
};
const PAPERS: Readonly<Record<PaperKind, string>> = { full: 'Full paper', short: 'Short paper', waec: 'WAEC paper', path: 'Path Finder' };
type Mode = 'jamb' | 'waec' | 'path';
const PAGES: Readonly<Record<Mode, { title: string; sub: string; kinds: readonly PaperKind[] }>> = {
  jamb: { title: 'JAMB practice', kinds: ['full', 'short'], sub: 'Use of English and three subjects, timed like the real thing. These are practice questions from your syllabus, not past JAMB questions, and the score is an estimate.' },
  waec: { title: 'WAEC practice', kinds: ['waec'], sub: 'One subject at a time, against the clock, with a grade at the end. These are practice questions from your syllabus, not past WAEC questions, and the grade is an estimate.' },
  path: { title: 'Path Finder', kinds: ['path'], sub: 'Questions from the three streams, so you can see where you are strong today. It helps you choose. It does not choose for you.' },
};
type Order = { kind: 'full' | 'short'; subjects: string[] } | { kind: 'waec'; subjects: string[] } | { kind: 'path' };

function JambForm({ data, busy, onStart }: { data: ExamOverview; busy: boolean; onStart: (order: Order) => void }) {
  const [kind, setKind] = useState<'full' | 'short'>('short');
  // The three from last time, without Use of English.
  const [subjects, setSubjects] = useState<string[]>(data.history.find((p) => p.kind === 'full' || p.kind === 'short')?.subjects.filter((s) => data.subjects.includes(s)) ?? []);
  const toggle = (name: string) => setSubjects((now) => (now.includes(name) ? now.filter((n) => n !== name) : now.length < 3 ? [...now, name] : now));
  const left = 3 - subjects.length;
  return (
    <form className="qcard" aria-label="New paper" onSubmit={(e: FormEvent) => { e.preventDefault(); if (left === 0) onStart({ kind, subjects }); }}>
      <fieldset className="hub__topics">
        <legend>1. Paper</legend>
        <div className="topics topics--wide">
          {(['short', 'full'] as const).map((k) => {
            const p = data.papers[k];
            return (
              <label key={k} className="topic">
                <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} />
                <span className="topic__body">
                  <span className="topic__name">{PAPERS[k]}</span>
                  <span className="topic__meta">{p.english + p.other * 3} questions in {p.minutes} minutes: {p.english} Use of English, {p.other} in each subject</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <fieldset className="hub__topics exam__gap">
        <legend>2. Your three subjects</legend>
        <p className="topic__meta exam__note">Use of English is always included. Not sure which three? <Link to="/path">My path</Link> shows the ones for each course.</p>
        <div className="picks">
          {data.subjects.map((name) => (
            <label key={name} className="pick"><input type="checkbox" checked={subjects.includes(name)} disabled={left === 0 && !subjects.includes(name)} onChange={() => toggle(name)} /><span>{name}</span></label>
          ))}
        </div>
      </fieldset>
      <div className="hub__actions">
        <button type="submit" className="btn btn--primary" disabled={busy || left > 0}><span className="btn__label">Start the paper</span><Icon name="i-arrow-right" /></button>
        <p className="hub__hint">{left > 0 ? `Choose ${count(left, 'more subject')}.` : 'The clock starts at once and keeps running if you leave. You see your answers when you finish.'}</p>
      </div>
    </form>
  );
}

function WaecForm({ data, busy, onStart }: { data: ExamOverview; busy: boolean; onStart: (order: Order) => void }) {
  const [search] = useSearchParams();
  const [subject, setSubject] = useState(() => data.waec.subjects.find((s) => s === search.get('subject')) ?? null);
  return (
    <form className="qcard" aria-label="New paper" onSubmit={(e: FormEvent) => { e.preventDefault(); if (subject) onStart({ kind: 'waec', subjects: [subject] }); }}>
      <fieldset className="hub__topics">
        <legend>Choose a subject</legend>
        <p className="topic__meta exam__note">{data.waec.questions} questions in {data.waec.minutes} minutes, from SS 1 to SS 3.</p>
        <div className="picks">
          {data.waec.subjects.map((name) => <label key={name} className="pick"><input type="radio" name="subject" checked={subject === name} onChange={() => setSubject(name)} /><span>{name}</span></label>)}
        </div>
      </fieldset>
      <div className="hub__actions">
        <button type="submit" className="btn btn--primary" disabled={busy || !subject}><span className="btn__label">Start the paper</span><Icon name="i-arrow-right" /></button>
        <p className="hub__hint">{subject ? 'The clock starts at once and keeps running if you leave. You see your answers when you finish.' : 'Choose one subject.'} WAEC also has theory and practical papers. Practise those with your teacher.</p>
      </div>
    </form>
  );
}

function PathStart({ data, busy, onStart }: { data: ExamOverview; busy: boolean; onStart: (order: Order) => void }) {
  return (
    <div className="qcard">
      <h2>{data.path.questions} questions in {data.path.minutes} minutes</h2>
      <p className="quiz__sub exam__gap">There are three parts, one for Science, one for Arts and one for Commercial, all from your JSS subjects. Answer every question on your own, even when you are not sure. A true picture helps you most, and you can take it again.</p>
      <div className="hub__actions">
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => onStart({ kind: 'path' })}><span className="btn__label">Start the Path Finder</span><Icon name="i-arrow-right" /></button>
        <p className="hub__hint">The clock starts at once and keeps running if you leave.</p>
      </div>
    </div>
  );
}

function Start({ mode, data, busy, onStart, onResume, onOpen }: { mode: Mode; data: ExamOverview; busy: boolean; onStart: (order: Order) => void; onResume: () => void; onOpen: (id: string) => void }) {
  const history = data.history.filter((p) => PAGES[mode].kinds.includes(p.kind));
  if (!(mode === 'path' ? data.path.open : data.open) && !data.current && history.length === 0) return <div className="qcard"><h2>{PAGES[mode].title} opens in {mode === 'path' ? 'JSS 3' : 'SS 3'}</h2><p className="quiz__sub">Until then, quizzes across a whole subject are the best way to get ready.</p><div className="results__actions exam__gap"><Link className="btn btn--primary" to="/quiz"><span className="btn__label">Go to quizzes</span></Link></div></div>;
  return (
    <>
      {data.current && (
        <section className="qcard resume" aria-labelledby="resume-title">
          <div><h2 id="resume-title">You have a paper open</h2><p className="topic__meta">{PAPERS[data.current.kind]} · {clock(data.current.secondsLeft)} left. The clock is still running.</p></div>
          <button type="button" className="btn btn--primary" disabled={busy} onClick={onResume}><span className="btn__label">Go back to it</span><Icon name="i-arrow-right" /></button>
        </section>
      )}
      {!data.current && (mode === 'path' ? data.path.open : data.open) && (
        mode === 'jamb' ? <JambForm data={data} busy={busy} onStart={onStart} /> : mode === 'waec' ? <WaecForm data={data} busy={busy} onStart={onStart} /> : <PathStart data={data} busy={busy} onStart={onStart} />
      )}
      {history.length > 0 && (
        <section className="qcard" aria-labelledby="past-title">
          <h2 id="past-title">Papers you have done</h2>
          <ul className="bytopic">
            {history.map((p) => (
              <li key={p.id}>
                <span>{p.kind === 'waec' ? p.subjects[0] : PAPERS[p.kind]} · {when(p.finishedAt)}{p.kind !== 'waec' && <small>{p.subjects.join(', ')}</small>}</span>
                <strong>{p.grade ? `${p.grade} (${p.total}%)` : `${p.total} of ${p.outOf}`}</strong>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpen(p.id)} aria-label={`See the ${PAPERS[p.kind].toLowerCase()} from ${when(p.finishedAt)}`}><span className="btn__label">See it</span></button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Sitting({ paper, onDone, onLost }: { paper: Paper; onDone: (id: string) => void; onLost: () => void }) {
  const toast = useToast();
  const [answers, setAnswers] = useState<ReadonlyMap<number, number>>(() => new Map(paper.questions.flatMap((q) => (q.chosen === null ? [] : [[q.number, q.chosen]]))));
  const [at, setAt] = useState(() => Math.max(0, paper.questions.findIndex((q) => q.chosen === null)));
  const [ends] = useState(() => Date.now() + paper.secondsLeft * 1000);
  const [left, setLeft] = useState(paper.secondsLeft);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const ended = useRef(false);
  const question = paper.questions[at];
  const section = paper.sections.findLast((s) => at >= s.from);
  const blank = paper.questions.length - answers.size;

  const finish = useCallback(async () => {
    if (ended.current) return;
    ended.current = true;
    setBusy(true);
    await saving.current;
    try {
      await api('POST', `/exams/${paper.id}/finish`);
    } catch (error) {
      // 409 means the clock already closed it: the result is ready all the same.
      if (!(error instanceof ApiError && error.status === 409)) {
        toast(messageOf(error));
        ended.current = false;
        return setBusy(false);
      }
    }
    onDone(paper.id);
  }, [paper.id, onDone, toast]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const seconds = Math.round((ends - Date.now()) / 1000);
      setLeft(seconds);
      if (seconds <= 0) void finish();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [ends, finish]);
  useEffect(() => title.current?.focus({ preventScroll: true }), [at]);

  const pick = useCallback((number: number, option: number) => {
    const before = answers.get(number);
    setAnswers((now) => new Map(now).set(number, option));
    // One after another, so the last choice is the one that is kept.
    saving.current = saving.current.then(() => api('PUT', `/exams/${paper.id}/answers`, { number, option })).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 409) return onLost();
      setAnswers((now) => {
        const next = new Map(now);
        if (before === undefined) next.delete(number);
        else next.set(number, before);
        return next;
      });
      toast(`Question ${number} was not saved. ${messageOf(error)}`);
    });
  }, [answers, paper.id, onLost, toast]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || !question) return;
      const option = LETTERS.indexOf(event.key.toUpperCase());
      if (option >= 0) pick(question.number, option);
      if (event.key.toLowerCase() === 'n') setAt((n) => Math.min(n + 1, paper.questions.length - 1));
      if (event.key.toLowerCase() === 'p') setAt((n) => Math.max(n - 1, 0));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [question, pick, paper.questions.length]);

  if (!question) return null;
  return (
    <div className="sit">
      <div className="qcard sit__bar">
        <div className="picks" role="group" aria-label="Subjects">
          {paper.sections.map((s) => <button key={s.subject} type="button" className="btn btn--ghost btn--sm" aria-pressed={s === section} onClick={() => setAt(s.from)}><span className="btn__label">{s.subject}</span></button>)}
        </div>
        <p className={`sit__clock${left < 300 ? ' sit__clock--low' : ''}`} role="timer" aria-label="Time left"><Icon name="i-clock" />{clock(left)}</p>
      </div>
      <section className="qcard ask" aria-labelledby="ask-title">
        <header className="ask__head"><h2 id="ask-title" tabIndex={-1} ref={title}>Question {question.number} of {paper.questions.length}</h2><span className="level">{section?.subject}</span></header>
        <div className="ask__prompt"><MathText>{question.prompt}</MathText></div>
        <fieldset className="options">
          <legend className="sr-only">Choose one answer</legend>
          {question.options.map((option, i) => (
            <label key={i} className="option">
              <input type="radio" name={`q${question.number}`} checked={answers.get(question.number) === i} onChange={() => pick(question.number, i)} />
              <span className="option__key" aria-hidden="true">{LETTERS[i]}</span>
              <span className="option__text"><MathText>{option}</MathText></span>
            </label>
          ))}
        </fieldset>
        <div className="ask__actions">
          <button type="button" className="btn btn--secondary" disabled={at === 0} onClick={() => setAt(at - 1)}><Icon name="i-arrow-left" /><span className="btn__label">Previous</span></button>
          <button type="button" className="btn btn--primary" disabled={at === paper.questions.length - 1} onClick={() => setAt(at + 1)}><span className="btn__label">Next</span><Icon name="i-arrow-right" /></button>
          <span className="ask__keys" aria-hidden="true">Keys: A to D, N next, P previous</span>
        </div>
      </section>
      <section className="qcard" aria-labelledby="map-title">
        <h2 id="map-title">{answers.size} of {paper.questions.length} answered</h2>
        <div className="sit__map">
          {paper.questions.map((q, i) => (
            <button key={q.number} type="button" className={`dotq${answers.has(q.number) ? ' dotq--done' : ''}`} aria-current={i === at ? 'true' : undefined} aria-label={`Question ${q.number}, ${answers.has(q.number) ? 'answered' : 'blank'}`} onClick={() => setAt(i)}>{q.number}</button>
          ))}
        </div>
        {asking ? (
          <div className="sit__sure" role="group" aria-label="Finish the paper?">
            <p>{blank > 0 ? `${count(blank, 'question is', 'questions are')} still blank. ` : ''}You can't change anything after this.</p>
            <button type="button" className="btn btn--primary" autoFocus disabled={busy} onClick={() => void finish()}><span className="btn__label">{busy ? 'Marking…' : 'Finish and mark'}</span></button>
            <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => setAsking(false)}><span className="btn__label">Keep going</span></button>
          </div>
        ) : <button type="button" className="btn btn--secondary" onClick={() => setAsking(true)}><span className="btn__label">Finish the paper</span></button>}
      </section>
    </div>
  );
}

function Review({ review, onBack }: { review: ExamReview; onBack: () => void }) {
  const path = review.kind === 'path';
  const best = [...review.result.subjects].sort((a, b) => b.score - a.score);
  const tied = best.filter((s) => s.score === best[0]?.score);
  const { result } = review;
  const title = useRef<HTMLHeadingElement>(null);
  const [only, setOnly] = useState(true);
  useEffect(() => title.current?.focus(), []);
  const missed = review.questions.filter((q) => q.chosen !== q.correct);
  const shown = only ? missed : review.questions;
  return (
    <section className="results" aria-labelledby="results-title">
      <div className="qcard score">
        <div><p className="score__topic">{review.kind === 'waec' ? `${result.subjects[0]?.subject ?? ''}, practice estimate` : path ? 'Path Finder' : `${PAPERS[review.kind]}, practice estimate`}</p><h2 id="results-title" tabIndex={-1} ref={title}>{path ? (tied.length === 1 ? `Your strongest part today is ${tied[0]?.subject ?? ''}` : `${tied.map((s) => s.subject).join(' and ')} are level`) : review.grade ? `That is about a ${review.grade}` : `You scored ${result.total} of ${result.outOf}`}</h2><p className="topic__meta">{result.correct} of {result.questions} right, {result.answered} answered, in {count(result.minutes, 'minute')}</p></div>
        <p className="score__big" aria-hidden="true"><span>{path ? (best[0]?.score ?? 0) : result.total}</span><small>/{path ? 100 : result.outOf}</small></p>
      </div>
      {review.kind !== 'waec' && <div className="qcard" aria-labelledby="by-title">
        <h2 id="by-title">{path ? 'Each stream, out of 100' : 'Each subject, out of 100'}</h2>
        <ul className="bytopic">{result.subjects.map((s) => <li key={s.subject}><span>{s.subject}<small>{s.correct} of {s.count} right</small></span><span className="meter" aria-hidden="true"><span style={{ width: `${s.score}%` }} /></span><strong>{s.score}</strong></li>)}</ul>
      </div>}
      {result.revise.length > 0 && (
        <div className="qcard" aria-labelledby="revise-title">
          <h2 id="revise-title">Study these next</h2>
          <ul className="bytopic">
            {result.revise.map((t) => (
              <li key={`${t.subject}${t.topic}`}><span>{t.topic}<small>{t.subject} · {t.wrong} of {t.count} missed</small></span><Link className="btn btn--ghost btn--sm" to={`/tutor?topic=${encodeURIComponent(t.topic)}`} aria-label={`Learn ${t.topic} with the AI Tutor`}><span className="btn__label">Learn it</span></Link></li>
            ))}
          </ul>
        </div>
      )}
      <div className="qcard review" aria-labelledby="review-title">
        <header className="evo__head"><h2 id="review-title">{only ? `The ${missed.length} you missed` : 'Every question'}</h2><button type="button" className="btn btn--ghost btn--sm" onClick={() => setOnly(!only)}><span className="btn__label">{only ? 'Show all' : 'Show only missed'}</span></button></header>
        <div className="review__list">
          {shown.map((q) => {
            const right = q.chosen === q.correct;
            return (
              <details key={q.number} className={`rv ${right ? 'rv--ok' : 'rv--no'}`}>
                <summary><Icon name={right ? 'i-check' : 'i-close'} /><span className="rv__label">Question {q.number}: {right ? 'correct' : q.chosen === null ? 'left blank' : 'missed'}</span><span className="level">{q.topic}</span></summary>
                <div className="rv__body">
                  <p className="rv__prompt"><MathText>{q.prompt}</MathText></p>
                  {q.chosen !== null && <p className="rv__line"><span className="rv__k">Your answer</span><MathText>{q.options[q.chosen] ?? ''}</MathText></p>}
                  <p className="rv__line"><span className="rv__k">Correct answer</span><MathText>{q.options[q.correct] ?? ''}</MathText></p>
                  <p className="rv__why"><MathText>{q.explanation}</MathText></p>
                </div>
              </details>
            );
          })}
        </div>
      </div>
      <div className="results__actions">
        {path && <Link className="btn btn--primary" to="/path"><span className="btn__label">See what it means for my path</span></Link>}
        {review.kind === 'waec' && <Link className="btn btn--primary" to="/exam-year"><span className="btn__label">See my exam year</span></Link>}
        <button type="button" className={`btn ${path || review.kind === 'waec' ? 'btn--secondary' : 'btn--primary'}`} onClick={onBack}><span className="btn__label">Back to {path ? 'the Path Finder' : review.kind === 'waec' ? 'WAEC practice' : 'JAMB practice'}</span></button>
      </div>
    </section>
  );
}

type View = { at: 'loading' } | { at: 'error'; message: string } | { at: 'start'; data: ExamOverview } | { at: 'sit'; paper: Paper } | { at: 'review'; review: ExamReview };

/** Timed papers: JAMB and WAEC practice in SS 3, and the Path Finder in JSS 3. */
export function Exam({ mode }: { mode: Mode }) {
  const page = PAGES[mode];
  useTitle(page.title);
  const toast = useToast();
  const [view, setView] = useState<View>({ at: 'loading' });
  const [busy, setBusy] = useState(false);
  const show = useCallback(async (find: () => Promise<View>) => {
    setBusy(true);
    try {
      setView(await find());
    } catch (error) {
      setView((now) => (now.at === 'start' ? now : { at: 'error', message: messageOf(error) }));
      toast(messageOf(error));
    }
    setBusy(false);
  }, [toast]);
  const home = useCallback(() => show(async () => ({ at: 'start', data: await api<ExamOverview>('GET', '/exams') })), [show]);
  const review = useCallback((id: string) => show(async () => ({ at: 'review', review: await api<ExamReview>('GET', `/exams/${encodeURIComponent(id)}`) })), [show]);
  useEffect(() => void home(), [home]);
  const lost = useCallback(() => {
    toast('That paper has ended.');
    void home();
  }, [home, toast]);

  return (
    <PageStyles sheets={[mathCss, quizCss, examCss]}>
      <Main className="quiz" labelledBy="exam-title">
        <div className="quiz__head">
          <div className="quiz__title"><h1 id="exam-title" tabIndex={-1}>{page.title}</h1></div>
          <p className="quiz__sub">{page.sub}</p>
        </div>
        {view.at === 'loading' && <div className="loading" aria-busy="true"><div className="skeleton" /><span className="sr-only">Loading {page.title}</span></div>}
        {view.at === 'error' && <div className="notice" role="alert"><Icon name="i-alert" /><p>{view.message}</p><button type="button" className="btn btn--secondary btn--sm" onClick={() => void home()}>Try again</button></div>}
        {view.at === 'start' && (
          <Start
            mode={mode} data={view.data} busy={busy}
            onStart={(order) => void show(async () => ({ at: 'sit', paper: (await api<{ paper: Paper }>('POST', '/exams', order)).paper }))}
            onResume={() => void show(async () => {
              const { paper } = await api<{ paper: Paper | null }>('GET', '/exams/current');
              return paper ? { at: 'sit', paper } : { at: 'start', data: await api<ExamOverview>('GET', '/exams') };
            })}
            onOpen={(id) => void review(id)}
          />
        )}
        {view.at === 'sit' && <Sitting key={view.paper.id} paper={view.paper} onDone={(id) => void review(id)} onLost={lost} />}
        {view.at === 'review' && <Review review={view.review} onBack={() => void home()} />}
      </Main>
    </PageStyles>
  );
}
