import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, messageOf } from '../lib/api';
import { count, plural, reducedMotion, signed } from '../lib/format';
import { useUser } from '../lib/session';
import { LEVEL_NAMES, type AnswerOutcome, type Difficulty, type OpenQuiz, type Question, type QuizOverview, type QuizResult, type QuizStart, type SetQuiz, type Topic } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import assignmentsCss from '../styles/assignments.css?url';
import mathCss from '../styles/math.css?url';
import quizCss from '../styles/quiz.css?url';
import { SetQuizzes } from '../ui/Assignments';
import { Icon } from '../ui/Icon';
import { MathText } from '../ui/MathText';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const LEVELS: Readonly<Record<Difficulty, string>> = { 1: 'Easy', 2: 'Medium', 3: 'Hard' };

/** A quiz can be finished early once this many are answered. */
const SHORTEST = 5;

type QuizName = Pick<Topic, 'name' | 'subject'>;

/** Only the quiz and question number go in the link; the server finds the student's own answer. */
function ExplainLink({ quizId, position }: { quizId: string; position: number }) {
  return (
    <Link className="btn btn--secondary btn--sm explain" to={`/tutor?mistake=${encodeURIComponent(`${quizId}:${position}`)}`}>
      <Icon name="i-tutor" /><span className="btn__label">Explain my mistake</span>
    </Link>
  );
}

const LENGTHS = [5, 10, 20, 40, 60] as const;
const DEFAULT_LENGTH = 20;
/** What a quiz covers: one topic, or a whole subject in this class or in every class so far. */
type Choice = { topicId: string } | { subject: string; scope: 'class' | 'stage' };

function Hub({ data, open, busy, onStart, onResume }: { data: QuizOverview; open: OpenQuiz | null; busy: boolean; onStart: (name: QuizName, body: Choice & { length: number }) => void; onResume: (quiz: OpenQuiz) => void }) {
  const { level } = useUser();
  const [params] = useSearchParams();
  const wanted = params.get('topic')?.trim().toLowerCase();
  const asked = data.topics.find((t) => t.id.toLowerCase() === wanted || t.name.toLowerCase() === wanted);
  const names = [...new Set(data.topics.map((t) => t.subject))];
  const tried = data.topics.filter((t) => t.tried);
  const weakest = tried.length > 0 ? tried.reduce((low, t) => (t.subjectScore < low.subjectScore ? t : low)) : undefined;
  const ranked = new Set(tried.map((t) => t.subject)).size > 1;
  const [subject, setSubject] = useState(asked?.subject ?? weakest?.subject ?? names[0] ?? '');
  const [picked, setPicked] = useState<string>(asked?.id ?? 'class');
  const [find, setFind] = useState('');
  const [length, setLength] = useState<number>(DEFAULT_LENGTH);
  const { percent, delta, deltaLabel } = data.confidence;

  if (data.topics.length === 0) {
    return <div className="notice"><Icon name="i-alert" /><p>There are no quizzes for your class yet. Your teacher can add questions.</p></div>;
  }
  const inSubject = data.topics.filter((t) => t.subject === subject);
  const ownClass = inSubject.filter((t) => t.level === level);
  const earlier = inSubject.length > ownClass.length;
  // A subject can have no topics in this class (JAMB subjects a school does not teach); then only the wider quiz makes sense.
  const scope = picked === 'class' && ownClass.length === 0 ? 'stage' : picked;
  const topic = inSubject.find((t) => t.id === scope);
  const pool = topic ? [topic] : scope === 'class' ? ownClass : inSubject;
  const available = pool.reduce((n, t) => n + t.questions, 0);
  const fresh = pool.reduce((n, t) => n + t.fresh, 0);
  const total = Math.min(length, available);
  const words = find.trim().toLowerCase();
  const shown = inSubject.filter((t) => t.name.toLowerCase().includes(words)).sort((x, y) => Number(y.level === level) - Number(x.level === level));

  const choose = (name: string) => {
    setSubject(name);
    setPicked('class');
    setFind('');
  };
  const start = () => {
    if (topic) onStart(topic, { topicId: topic.id, length });
    else onStart({ name: `${subject}: mixed topics`, subject }, { subject, scope: scope === 'class' ? 'class' : 'stage', length });
  };
  const row = (value: string, name: string, meta: string, tag?: string) => (
    <label key={value} className="topic">
      <input type="radio" name="topic" value={value} checked={scope === value} onChange={() => setPicked(value)} />
      <span className="topic__body">
        <span className="topic__name">{name}</span>
        <span className="topic__meta">{meta}</span>
        {tag && <span className="tag tag--focus">{tag}</span>}
      </span>
    </label>
  );
  return (
    <>
      {open && (
        <section className="qcard resume" aria-labelledby="resume-title">
          <div><h2 id="resume-title">Carry on where you stopped</h2><p className="topic__meta">{open.topic} · {open.answered} of {open.total} answered</p></div>
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => onResume(open)}><span className="btn__label">Continue quiz</span><Icon name="i-arrow-right" /></button>
        </section>
      )}
      <form className="qcard hub" aria-label="New quiz" onSubmit={(e) => { e.preventDefault(); start(); }}>
        <div className="hub__grid">
          <aside className="conf" aria-labelledby="conf-title">
            <h2 id="conf-title">Your confidence</h2>
            <p className="conf__value"><span>{percent}</span><small>%</small></p>
            <div className="meter" aria-hidden="true"><span style={{ width: `${percent}%` }} /></div>
            <p className="conf__note">{!deltaLabel ? 'A starting point. Your first quiz sets it.' : delta === 0 ? `No change ${deltaLabel}` : <><span className={delta > 0 ? 'up' : 'down'}>{signed(delta)}%</span> {deltaLabel}</>}</p>
            <p className="conf__lock"><Icon name="i-lock" /><span>Set by your answers, not by you. There is no slider: it changes automatically after every quiz.</span></p>
          </aside>
          <div className="hub__steps">
            <fieldset className="hub__topics">
              <legend>1. Subject</legend>
              <div className="picks">
                {names.map((name) => (
                  <label key={name} className="pick">
                    <input type="radio" name="subject" checked={name === subject} onChange={() => choose(name)} />
                    <span>{name}{ranked && name === weakest?.subject && <small>Weakest</small>}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="hub__topics">
              <legend>2. What to cover</legend>
              <div className="topics topics--wide">
                {ownClass.length > 0 && row('class', `All of ${subject}`, `${level ? LEVEL_NAMES[level] : 'Every class'} · ${count(ownClass.length, 'topic')} mixed`)}
                {earlier && row('stage', `${subject}, every class so far`, `${count(inSubject.length, 'topic')} mixed, for exam revision`)}
              </div>
              <label className="find"><Icon name="i-search" /><span className="sr-only">Find a topic in {subject}</span><input type="search" value={find} placeholder={`Or pick one topic: search ${count(inSubject.length, 'topic')}`} onChange={(e) => setFind(e.target.value)} /></label>
              <div className="topics topics--scroll">
                {shown.map((t) => row(t.id, t.name, `${t.level ? `${LEVEL_NAMES[t.level]} · ` : ''}${t.fresh < t.questions ? `${t.fresh} of ${t.questions} new to you` : `${count(t.questions, 'question')}`}`))}
                {shown.length === 0 && <p className="topic__meta">No topic in {subject} matches “{find}”.</p>}
              </div>
            </fieldset>
            <fieldset className="hub__topics">
              <legend>3. How many questions</legend>
              <div className="picks">
                {LENGTHS.map((n) => (
                  <label key={n} className="pick pick--number"><input type="radio" name="length" checked={n === length} onChange={() => setLength(n)} /><span>{n}</span></label>
                ))}
              </div>
            </fieldset>
          </div>
        </div>
        <div className="hub__actions">
          <button type="submit" className="btn btn--primary" disabled={busy || available === 0}><span className="btn__label">Start {total}-question quiz</span><Icon name="i-arrow-right" /></button>
          <p className="hub__hint">
            {total < length ? `There are ${available} questions here, so the quiz stops at ${total}. ` : ''}
            {fresh >= total ? 'Every question will be new to you. ' : fresh > 0 ? `${fresh} of them will be new to you; the rest are ones you have seen least. ` : 'You have seen all of these, so they come back in a different mix. '}
            You can leave and carry on later.{open ? ' Starting a new quiz drops the one you left open.' : ''}
          </p>
        </div>
      </form>
    </>
  );
}

function Ask({ quizId, topic, total, question, onNext, onFinish }: { quizId: string; topic: QuizName; total: number; question: Question; onNext: (outcome: AnswerOutcome) => void; onFinish: () => void }) {
  const toast = useToast();
  const [chosen, setChosen] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<AnswerOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const shownAt = useRef(performance.now());
  const title = useRef<HTMLHeadingElement>(null);
  const next = useRef<HTMLButtonElement>(null);

  useEffect(() => title.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (outcome) next.current?.focus();
  }, [outcome]);
  useEffect(() => {
    if (outcome) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const option = question.options[Number(event.key) - 1];
      if (option) setChosen(option.id);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [question, outcome]);

  const answered = question.number - (outcome ? 0 : 1);

  const check = async (event: FormEvent) => {
    event.preventDefault();
    if (!chosen || busy || outcome) return;
    setBusy(true);
    try {
      setOutcome(await api<AnswerOutcome>('POST', `/quizzes/${encodeURIComponent(quizId)}/answer`, { questionId: question.id, optionId: chosen, ms: Math.round(performance.now() - shownAt.current) }));
    } catch (error) {
      toast(messageOf(error));
    }
    setBusy(false);
  };

  return (
    <form className="qcard ask" aria-labelledby="ask-title" onSubmit={(e) => void check(e)}>
      <header className="ask__head">
        <h2 id="ask-title" tabIndex={-1} ref={title}>Question {question.number} of {total}</h2>
        <span className="level" data-level={question.difficulty}>{LEVELS[question.difficulty]}</span>
      </header>
      <div className="progress" aria-hidden="true"><span style={{ width: `${Math.round(((question.number - 1) / total) * 100)}%` }} /></div>
      <p className="ask__topic">{topic.name}{topic.subject && !topic.name.startsWith(topic.subject) ? ` · ${topic.subject}` : ''}</p>
      <div className="ask__prompt"><MathText>{question.prompt}</MathText></div>
      <fieldset className="options">
        <legend className="sr-only">Choose one answer</legend>
        {question.options.map((option, i) => {
          const right = outcome?.correctOptionId === option.id;
          const wrong = outcome !== null && !right && chosen === option.id;
          return (
            <label key={option.id} className={`option${right ? ' option--correct' : ''}${wrong ? ' option--wrong' : ''}`}>
              <input type="radio" name="answer" value={option.id} checked={chosen === option.id} disabled={outcome !== null} onChange={() => setChosen(option.id)} />
              <span className="option__key" aria-hidden="true">{i + 1}</span>
              <span className="option__text"><MathText>{option.text}</MathText></span>
              {right && <span className="option__badge"><Icon name="i-check" /><span>Correct answer</span></span>}
              {wrong && <span className="option__badge"><Icon name="i-close" /><span>Your answer</span></span>}
            </label>
          );
        })}
      </fieldset>
      <div role="status" aria-live="polite">
        {outcome && (
          <div className={`feedback ${outcome.correct ? 'feedback--ok' : 'feedback--no'}`}>
            <p className="feedback__verdict">{outcome.correct ? 'Correct.' : 'Not quite.'}</p>
            <p className="feedback__why"><MathText>{outcome.explanation}</MathText></p>
            {/* In the middle of a quiz it would lead away from it; every mistake can be explained from the results. */}
            {!outcome.correct && outcome.result && <ExplainLink quizId={quizId} position={question.number} />}
          </div>
        )}
      </div>
      <div className="ask__actions">
        {outcome ? (
          <button type="button" className="btn btn--primary" ref={next} onClick={() => onNext(outcome)}><span className="btn__label">{outcome.result ? 'See my results' : 'Next question'}</span><Icon name="i-arrow-right" /></button>
        ) : (
          <>
            <button type="submit" className="btn btn--primary" disabled={!chosen || busy}><span className="btn__label">Check answer</span></button>
            <span className="ask__keys" aria-hidden="true">Press 1–4 to choose</span>
          </>
        )}
        {answered >= SHORTEST && answered < total && <button type="button" className="btn btn--ghost ask__finish" onClick={onFinish}><span className="btn__label">Finish now</span></button>}
      </div>
    </form>
  );
}

function Results({ quizId, result, onAgain }: { quizId: string; result: QuizResult; onAgain: () => void }) {
  const { before, after } = result.evaluation.confidence;
  const delta = after - before;
  const title = useRef<HTMLHeadingElement>(null);
  const [now, setNow] = useState(reducedMotion() ? after : before);
  useEffect(() => {
    title.current?.focus();
    const start = performance.now();
    let raf = requestAnimationFrame(function step(time) {
      const t = reducedMotion() ? 1 : Math.min(1, (time - start) / 900);
      setNow(Math.round(before + (after - before) * (1 - (1 - t) ** 3)));
      if (t < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [before, after]);

  return (
    <section className="results" aria-labelledby="results-title">
      <div className="qcard score">
        <div><p className="score__topic">{result.topic}</p><h2 id="results-title" tabIndex={-1} ref={title}>You scored {result.correct} of {result.total}</h2></div>
        <p className="score__big" aria-hidden="true"><span>{result.correct}</span><small>/<span>{result.total}</span></small></p>
      </div>
      <div className="qcard evo" aria-labelledby="evo-title">
        <header className="evo__head">
          <h2 id="evo-title">Your confidence, updated automatically</h2>
          <span className="pill" data-trend={delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'}>{delta === 0 ? 'No change' : `${signed(delta)} ${plural(delta, 'point')}`}</span>
        </header>
        <div className="evo__numbers">
          <p className="evo__before"><span className="evo__label">Before</span><strong>{before}%</strong></p>
          <Icon name="i-arrow-right" className="ico evo__arrow" />
          <p className="evo__after"><span className="evo__label">Now</span><strong>{now}%</strong></p>
        </div>
        <div className="track" aria-hidden="true"><span className="track__before" style={{ width: `${before}%` }} /><span className="track__after" style={{ width: `${now}%` }} /></div>
        <h3 className="evo__why">Why it changed</h3>
        <ul className="why">{result.evaluation.reasons.map((reason) => <li key={reason}><Icon name="i-spark" /><span>{reason}</span></li>)}</ul>
      </div>
      {(result.byTopic?.length ?? 0) > 1 && (
        <div className="qcard" aria-labelledby="bytopic-title">
          <h2 id="bytopic-title">How each topic went</h2>
          <ul className="bytopic">
            {result.byTopic?.map((t) => (
              <li key={t.id}>
                <span>{t.name}</span><strong>{t.correct} of {t.total}</strong>
                {t.correct < t.total && <Link className="btn btn--ghost btn--sm" to={`/tutor?topic=${encodeURIComponent(t.name)}`} aria-label={`Learn ${t.name} with the AI Tutor`}><span className="btn__label">Learn it</span></Link>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="qcard review" aria-labelledby="review-title">
        <h2 id="review-title">Review your answers</h2>
        <div className="review__list">
          {result.review.map((item, i) => (
            <details key={i} className={`rv ${item.correct ? 'rv--ok' : 'rv--no'}`}>
              <summary><Icon name={item.correct ? 'i-check' : 'i-close'} /><span className="rv__label">Question {i + 1}: {item.correct ? 'correct' : 'missed'}</span><span className="level">{LEVELS[item.difficulty]}</span></summary>
              <div className="rv__body">
                <p className="rv__prompt"><MathText>{item.prompt}</MathText></p>
                <p className="rv__line"><span className="rv__k">Your answer</span><MathText>{item.yourAnswer}</MathText></p>
                <p className="rv__line"><span className="rv__k">Correct answer</span><MathText>{item.correctAnswer}</MathText></p>
                <p className="rv__why"><MathText>{item.explanation}</MathText></p>
                {!item.correct && <ExplainLink quizId={quizId} position={i + 1} />}
              </div>
            </details>
          ))}
        </div>
      </div>
      <div className="results__actions">
        <button type="button" className="btn btn--primary" onClick={onAgain}><Icon name="i-refresh" /><span className="btn__label">Take another quiz</span></button>
        <Link className="btn btn--secondary" to="/dashboard"><span className="btn__label">See your dashboard</span></Link>
        {result.correct < result.total && <Link className="btn btn--secondary" to="/flashcards"><span className="btn__label">Make cards from my mistakes</span></Link>}
        {result.correct < result.total && (result.byTopic?.length ?? 1) === 1 && <Link className="btn btn--ghost" to={`/tutor?topic=${encodeURIComponent(result.topic)}`}><span className="btn__label">Review {result.topic} with the AI Tutor</span></Link>}
      </div>
    </section>
  );
}

type View =
  | { at: 'loading' }
  | { at: 'error'; message: string }
  | { at: 'hub'; data: QuizOverview; open: OpenQuiz | null; set: SetQuiz[] }
  | { at: 'ask'; quizId: string; total: number; topic: QuizName; question: Question }
  | { at: 'results'; quizId: string; result: QuizResult };

export function QuizPage() {
  useTitle('Quizzes');
  const toast = useToast();
  const [view, setView] = useState<View>({ at: 'loading' });
  const [busy, setBusy] = useState(false);

  const loadHub = useCallback(async () => {
    setView({ at: 'loading' });
    try {
      const [data, current, set] = await Promise.all([
        api<QuizOverview>('GET', '/quizzes/topics'),
        api<{ quiz: OpenQuiz | null }>('GET', '/quizzes/current').catch(() => ({ quiz: null })),
        // The student's own quizzes still work when this list cannot be read.
        api<{ assignments: SetQuiz[] }>('GET', '/assignments').catch(() => {
          toast("We couldn't load the quizzes your teacher set. Reload the page to try again.");
          return { assignments: [] };
        }),
      ]);
      setView({ at: 'hub', data, open: current.quiz, set: set.assignments.filter((a) => a.doneAt === null) });
    } catch (error) {
      setView({ at: 'error', message: messageOf(error) });
    }
  }, [toast]);
  useEffect(() => void loadHub(), [loadHub]);

  const start = async (topic: QuizName, begin: () => Promise<QuizStart>) => {
    setBusy(true);
    try {
      const quiz = await begin();
      setView({ at: 'ask', topic, ...quiz });
    } catch (error) {
      toast(messageOf(error));
    }
    setBusy(false);
  };

  const finish = async (quizId: string) => {
    try {
      setView({ at: 'results', quizId, result: (await api<{ result: QuizResult }>('POST', `/quizzes/${encodeURIComponent(quizId)}/finish`)).result });
    } catch (error) {
      toast(messageOf(error));
    }
  };

  return (
    <PageStyles sheets={[mathCss, quizCss, assignmentsCss]}>
      <Main className="quiz" labelledBy="quiz-title">
        <div className="quiz__head">
          <div className="quiz__title">
            <h1 id="quiz-title" tabIndex={-1}>Quizzes</h1>
            <span className="powered"><Icon name="i-spark" />Adapts to you</span>
          </div>
          <p className="quiz__sub">From 5 to 60 questions on any subject you take. They adapt to you, and you get new questions before any comes back.</p>
        </div>
        {view.at === 'loading' && <div className="loading" aria-busy="true"><div className="skeleton skeleton--bar" /><div className="skeleton" /><span className="sr-only">Loading quizzes</span></div>}
        {view.at === 'error' && <div className="notice" role="alert"><Icon name="i-alert" /><p>{view.message}</p><button type="button" className="btn btn--secondary btn--sm" onClick={() => void loadHub()}>Try again</button></div>}
        {view.at === 'hub' && view.set.length > 0 && (
          <section className="qcard set-for-you" aria-labelledby="set-title">
            <h2 id="set-title">Set by your teacher</h2>
            <SetQuizzes
              quizzes={view.set}
              action={(q) => (
                <button type="button" className="btn btn--primary btn--sm" disabled={busy} aria-label={`Start the ${q.topic} quiz`} onClick={() => void start({ name: q.topic, subject: q.subject }, () => api<QuizStart>('POST', `/assignments/${encodeURIComponent(q.id)}/start`))}><span className="btn__label">Start quiz</span></button>
              )}
            />
          </section>
        )}
        {view.at === 'hub' && <Hub data={view.data} open={view.open} busy={busy} onStart={(name, body) => void start(name, () => api<QuizStart>('POST', '/quizzes', body))} onResume={(quiz) => setView({ at: 'ask', quizId: quiz.quizId, total: quiz.total, topic: { name: quiz.topic, subject: '' }, question: quiz.question })} />}
        {view.at === 'ask' && (
          <Ask
            key={view.question.id} quizId={view.quizId} topic={view.topic} total={view.total} question={view.question}
            onFinish={() => void finish(view.quizId)}
            onNext={(outcome) => {
              if (outcome.next) setView({ ...view, question: outcome.next });
              else if (outcome.result) setView({ at: 'results', quizId: view.quizId, result: outcome.result });
            }}
          />
        )}
        {view.at === 'results' && <Results quizId={view.quizId} result={view.result} onAgain={() => void loadHub()} />}
      </Main>
    </PageStyles>
  );
}
