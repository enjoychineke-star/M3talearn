import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { api, messageOf } from '../lib/api';
import { count, plural } from '../lib/format';
import type { Curriculum, Difficulty, Draft, DraftPage, DraftStatus, NumericCheck, QuestionText, StarterQuestion, TopicCoverage } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import mathCss from '../styles/math.css?url';
import questionsCss from '../styles/questions.css?url';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-names';
import { MathText } from '../ui/MathText';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const QUIZ_LENGTH = 5;
const DIFFICULTY: Readonly<Record<Difficulty, string>> = { 1: 'Easy', 2: 'Medium', 3: 'Hard' };
const LETTERS = 'ABCD';
type Tab = 'starter' | DraftStatus;
const TABS: readonly [Tab, string, string][] = [
  ['starter', 'Came with M3taLearn', 'No questions on this topic came with M3taLearn.'],
  ['pending', 'Waiting', 'Nothing is waiting for a decision.'],
  ['approved', 'Approved', 'No question has been approved here yet.'],
  ['rejected', 'Rejected', 'No question has been rejected.'],
  ['withdrawn', 'Withdrawn', 'No question has been withdrawn.'],
];
const toDo = (t: TopicCoverage): number => t.pending + t.toCheck;

/* ------------------------------------------------------------------ writing and editing */

interface Written extends QuestionText { numeric: NumericCheck | null }

/** One question's words, answers and working. Used for a new question and for fixing one before approving it. */
function QuestionForm({ start, submitLabel, onSubmit, onCancel }: { start?: Written; submitLabel: string; onSubmit: (q: Written) => Promise<void>; onCancel?: () => void }) {
  const id = useId();
  const [prompt, setPrompt] = useState(start?.prompt ?? '');
  const [options, setOptions] = useState(start?.options ?? ['', '', '', '']);
  const [why, setWhy] = useState(start?.explanation ?? '');
  const [difficulty, setDifficulty] = useState<Difficulty>(start?.difficulty ?? 2);
  const [expression, setExpression] = useState(start?.numeric?.expression ?? '');
  const [places, setPlaces] = useState(String(start?.numeric?.decimalPlaces ?? 0));
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const answers = options.map((o) => o.trim());
    const decimalPlaces = Number(places);
    const wrong = prompt.trim().length < 10 ? 'The question needs at least 10 characters.'
      : answers.some((o) => !o) ? 'Fill in the correct answer and all three wrong answers.'
        : new Set(answers.map((o) => o.toLowerCase())).size !== 4 ? 'The four answers must all be different.'
          : why.trim().length < 10 ? 'Write the working so students can learn from it.'
            : expression.trim() && !(places.trim() && Number.isInteger(decimalPlaces) && decimalPlaces >= 0 && decimalPlaces <= 6) ? 'Decimal places must be a whole number from 0 to 6.' : '';
    setProblem(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      await onSubmit({ prompt: prompt.trim(), options: answers, explanation: why.trim(), difficulty, numeric: expression.trim() ? { expression: expression.trim(), decimalPlaces } : null });
      if (!start) {
        setPrompt('');
        setOptions(['', '', '', '']);
        setWhy('');
        setExpression('');
        setPlaces('0');
      }
    } catch (e) {
      setProblem(messageOf(e));
    }
    setBusy(false);
  };
  const answer = (i: number, label: string) => (
    <div className="field" key={i}><label htmlFor={`${id}-o${i}`}>{label}</label><input id={`${id}-o${i}`} type="text" maxLength={200} autoComplete="off" value={options[i]} onChange={(e) => setOptions(options.map((o, at) => (at === i ? e.target.value : o)))} /></div>
  );
  return (
    <form className="own__form" noValidate onSubmit={(e) => void submit(e)}>
      <div className="field"><label htmlFor={`${id}-q`}>Question</label><textarea id={`${id}-q`} rows={3} maxLength={600} value={prompt} aria-describedby={`${id}-maths`} onChange={(e) => setPrompt(e.target.value)} /><p className="field__hint" id={`${id}-maths`}>Put maths between dollar signs, for example $x^2 + 3$.</p></div>
      {answer(0, 'Correct answer')}
      <div className="own__wrong">{[1, 2, 3].map((i) => answer(i, `Wrong answer ${i}`))}</div>
      <div className="field"><label htmlFor={`${id}-why`}>Explanation (the working)</label><textarea id={`${id}-why`} rows={3} maxLength={2000} value={why} onChange={(e) => setWhy(e.target.value)} /></div>
      <div className="own__row">
        <div className="field"><label htmlFor={`${id}-d`}>Difficulty</label><select id={`${id}-d`} value={difficulty} onChange={(e) => setDifficulty(Number(e.target.value) as Difficulty)}>{([1, 2, 3] as const).map((d) => <option key={d} value={d}>{DIFFICULTY[d]}</option>)}</select></div>
        <div className="field"><label htmlFor={`${id}-e`}>Number check (optional)</label><input id={`${id}-e`} type="text" maxLength={200} placeholder="12*15" autoComplete="off" aria-describedby={`${id}-hint`} value={expression} onChange={(e) => setExpression(e.target.value)} /></div>
        <div className="field"><label htmlFor={`${id}-p`}>Decimal places</label><input id={`${id}-p`} type="number" min={0} max={6} value={places} onChange={(e) => setPlaces(e.target.value)} /></div>
      </div>
      <p className="field__hint" id={`${id}-hint`}>If the answer is a number, type the calculation (use * for times, ^ for powers). The computer then checks your marked answer.</p>
      <p className="field__error" role="alert">{problem}</p>
      <div className="draft__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy}><span className="btn__label">{submitLabel}</span></button>
        {onCancel && <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel}><span className="btn__label">Cancel</span></button>}
      </div>
    </form>
  );
}

function AddQuestions({ topic, onAdded }: { topic: TopicCoverage; onAdded: () => Promise<void> }) {
  const toast = useToast();
  const [difficulty, setDifficulty] = useState('mixed');
  const [howMany, setHowMany] = useState(5);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const generate = async () => {
    setBusy(true);
    setNote('Writing questions… this can take up to a minute.');
    try {
      const made = await api<{ created: Draft[]; rejected: unknown[]; duplicates: number }>('POST', '/authoring/generate', { topicId: topic.topicId, difficulty: difficulty === 'mixed' ? 'mixed' : Number(difficulty), count: howMany }, 90_000);
      const dropped = made.rejected.length;
      setNote([
        `${count(made.created.length, 'new question is', 'new questions are')} waiting for your decision.`,
        dropped > 0 && `${dropped} failed the automatic checks and ${plural(dropped, 'was', 'were')} dropped.`,
        made.duplicates > 0 && `${made.duplicates} repeated an existing question.`,
      ].filter(Boolean).join(' '));
      await onAdded();
    } catch (e) {
      setNote(messageOf(e));
    }
    setBusy(false);
  };
  return (
    <section className="acard" aria-labelledby="add-title">
      <div className="acard__head"><div><h2 id="add-title">2. Add questions</h2><p className="acard__sub">{topic.subject} · {topic.level} · {topic.name}</p></div></div>
      <div className="gen">
        <div className="field"><label htmlFor="gen-difficulty">Difficulty</label><select id="gen-difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}><option value="mixed">A mix</option><option value="1">Easy</option><option value="2">Medium</option><option value="3">Hard</option></select></div>
        <div className="field"><label htmlFor="gen-count">How many</label><select id="gen-count" value={howMany} onChange={(e) => setHowMany(Number(e.target.value))}><option>3</option><option>5</option><option>8</option></select></div>
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void generate()}><Icon name="i-spark" /><span className="btn__label">Write with AI</span></button>
      </div>
      <p className="gen__note" role="status">{note}</p>
      <details className="own">
        <summary>Write one yourself</summary>
        <QuestionForm
          submitLabel="Add to the queue"
          onSubmit={async ({ numeric, ...q }) => {
            await api('POST', '/authoring/drafts', { topicId: topic.topicId, ...q, ...(numeric ? { numeric } : {}) });
            toast('Added. It is waiting for a decision.');
            await onAdded();
          }}
        />
      </details>
    </section>
  );
}

/* ------------------------------------------------------------------ deciding */

function QuestionBody({ q }: { q: QuestionText }) {
  return (
    <>
      <p className="draft__prompt"><MathText>{q.prompt}</MathText></p>
      <ol className="draft__options" aria-label="Answers">
        {q.options.map((text, i) => (
          <li key={i} className={`draft__option${i === 0 ? ' draft__option--right' : ''}`}><strong>{LETTERS[i]}</strong><MathText>{text}</MathText>{i === 0 && <span className="draft__tag"><Icon name="i-check" />Marked correct</span>}</li>
        ))}
      </ol>
      <p className="draft__why"><strong>Working: </strong><MathText>{q.explanation}</MathText></p>
    </>
  );
}

/** Taking a live question away asks first, and says what follows. */
function Withdraw({ onWithdraw, children }: { onWithdraw: (note: string) => Promise<void>; children?: ReactNode }) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  if (!asking) return <div className="draft__actions">{children}<button type="button" className="btn btn--secondary btn--sm" onClick={() => setAsking(true)}><span className="btn__label">Withdraw from quizzes</span></button></div>;
  return (
    <div className="draft__actions">
      <div className="field"><label htmlFor={id}>What is wrong with it? (optional)</label><input id={id} type="text" maxLength={500} autoComplete="off" autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => { setBusy(true); onWithdraw(note.trim()).catch((e: unknown) => { setProblem(messageOf(e)); setBusy(false); }); }}><span className="btn__label">Yes, withdraw it</span></button>
      <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => setAsking(false)}><span className="btn__label">Keep it</span></button>
      <p className="field__error" role="alert">{problem || `Students stop getting this question straight away. If the topic drops below ${QUIZ_LENGTH} questions, its quiz closes.`}</p>
    </div>
  );
}

const CHECKS: Readonly<Record<Draft['check']['status'], { chip: string; icon: IconName; text: string }>> = {
  passed: { chip: 'chip--ok', icon: 'i-check', text: 'Answer checked by computer' },
  unchecked: { chip: 'chip--warn', icon: 'i-eye', text: 'Not checked by computer' },
  failed: { chip: 'chip--bad', icon: 'i-close', text: 'Check failed' },
};

function DraftCard({ d, onDecided }: { d: Draft; onDecided: (said: string) => Promise<void> }) {
  const id = useId();
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const review = (body: Record<string, unknown>) => api('POST', `/authoring/drafts/${d.id}/review`, body);
  const decide = async (decision: 'approve' | 'reject') => {
    if (decision === 'reject' && note.trim().length < 3) return setProblem('Say briefly why you are rejecting it, so the next one can be better.');
    setProblem('');
    setBusy(true);
    try {
      await review({ decision, note: note.trim() });
      await onDecided(decision === 'approve' ? 'Approved. Students can now get this question.' : 'Rejected.');
    } catch (e) {
      setProblem(messageOf(e));
      setBusy(false);
    }
  };
  const check = CHECKS[d.check.status];
  return (
    <li className="draft">
      <div className="draft__top">
        <span className="chip"><Icon name={d.source === 'ai' ? 'i-spark' : 'i-notes'} />{d.source === 'ai' ? 'Written by AI' : 'Written by a teacher'}</span>
        <span className="chip">{DIFFICULTY[d.difficulty]}</span>
        <span className={`chip ${check.chip}`}><Icon name={check.icon} />{check.text}</span>
      </div>
      {editing ? (
        <QuestionForm start={d} submitLabel="Approve with changes" onCancel={() => setEditing(false)} onSubmit={async (edits) => { await review({ decision: 'approve', note: '', edits }); await onDecided('Approved. Students can now get this question.'); }} />
      ) : (
        <>
          <QuestionBody q={d} />
          {d.check.note && <p className="draft__check">{d.check.note}</p>}
          {d.status !== 'pending' && d.reviewNote && <p className="draft__note">Note: {d.reviewNote}</p>}
          {d.status === 'pending' && (
            <div className="draft__actions">
              <div className="field"><label htmlFor={id}>Note</label><input id={id} type="text" maxLength={500} autoComplete="off" placeholder="Why? (needed to reject)" value={note} onChange={(e) => { setNote(e.target.value); setProblem(''); }} /></div>
              <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void decide('approve')}><Icon name="i-check" /><span className="btn__label">Approve</span></button>
              <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => setEditing(true)}><span className="btn__label">Edit</span></button>
              <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={() => void decide('reject')}><Icon name="i-close" /><span className="btn__label">Reject</span></button>
              <p className="field__error" role="alert">{problem}</p>
            </div>
          )}
          {d.status === 'approved' && <Withdraw onWithdraw={async (why) => { await api('POST', `/authoring/drafts/${d.id}/withdraw`, { note: why }); await onDecided('Question withdrawn.'); }} />}
        </>
      )}
    </li>
  );
}

function StarterCard({ q, topicId, onDecided }: { q: StarterQuestion; topicId: string; onDecided: (said: string) => Promise<void> }) {
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = (decision: 'confirm' | 'withdraw', note = '') => api('POST', `/authoring/bank/${encodeURIComponent(q.id)}`, { topicId, decision, note });
  const confirm = async () => {
    setBusy(true);
    try {
      await decide('confirm');
      await onDecided('Marked as correct.');
    } catch (e) {
      setProblem(messageOf(e));
    }
    setBusy(false);
  };
  return (
    <li className="draft">
      <div className="draft__top">
        <span className="chip">{DIFFICULTY[q.difficulty]}</span>
        <span className={`chip ${q.checked ? 'chip--ok' : 'chip--warn'}`}><Icon name={q.checked ? 'i-check' : 'i-eye'} />{q.checked ? 'Checked by a teacher' : 'No teacher has checked this'}</span>
      </div>
      <QuestionBody q={q} />
      <Withdraw onWithdraw={async (note) => { await decide('withdraw', note); await onDecided('Question withdrawn.'); }}>
        {!q.checked && <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void confirm()}><Icon name="i-check" /><span className="btn__label">This is correct</span></button>}
      </Withdraw>
      <p className="field__error" role="alert">{problem}</p>
    </li>
  );
}

function Decide({ topic, tab, setTab, version, onChanged }: { topic: TopicCoverage; tab: Tab; setTab: (tab: Tab) => void; version: number; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const starter = tab === 'starter';
  // `version` is not read by the server. It fetches the list again after something was added.
  const { data, error, reload } = useLoad<Partial<DraftPage> & { questions?: StarterQuestion[] }>(
    starter ? `/authoring/bank?topicId=${topic.topicId}` : `/authoring/drafts?topicId=${topic.topicId}&status=${tab}&page=${page}&v=${version}`,
  );
  const decided = async (said: string) => {
    toast(said);
    await Promise.all([reload(), onChanged()]);
  };
  const waiting = { starter: topic.toCheck, pending: topic.pending } as Partial<Record<Tab, number>>;
  const pages = data?.pages ?? 1;
  const empty = data && (starter ? data.questions : data.drafts)?.length === 0;
  return (
    <section className="acard" aria-labelledby="queue-title">
      <div className="acard__head">
        <div><h2 id="queue-title">3. Decide</h2><p className="acard__sub">{starter ? `These questions on ${topic.name} are already in quizzes. Check that each one is right.` : `Questions on ${topic.name}. Students only see the approved ones.`}</p></div>
        <div className="tabs" role="group" aria-label="Show">
          {TABS.map(([key, label]) => <button key={key} type="button" className="tab" aria-pressed={key === tab} onClick={() => { setTab(key); setPage(1); }}>{label}{waiting[key] ? ` (${waiting[key]})` : ''}</button>)}
        </div>
      </div>
      {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
      {!data && !error && <p className="empty" role="status">Loading questions…</p>}
      <ul className="drafts">
        {data?.questions?.map((q) => <StarterCard key={q.id} q={q} topicId={topic.topicId} onDecided={decided} />)}
        {data?.drafts?.map((d) => <DraftCard key={d.id} d={d} onDecided={decided} />)}
      </ul>
      {empty && <p className="empty">{TABS.find(([key]) => key === tab)?.[2]}</p>}
      {(pages > 1 || page > 1) && (
        <nav className="pager" aria-label="Pages">
          <button type="button" className="btn btn--secondary btn--sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><span className="btn__label">Previous</span></button>
          <span>Page {page} of {pages}</span>
          <button type="button" className="btn btn--secondary btn--sm" disabled={page >= pages} onClick={() => setPage(page + 1)}><span className="btn__label">Next</span></button>
        </nav>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ the page */

function Bank({ curriculum }: { curriculum: Curriculum }) {
  const [subject, setSubject] = useState(curriculum.subjects[0]?.id ?? '');
  const [level, setLevel] = useState('');
  const [waitingOnly, setWaitingOnly] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('starter');
  const { data, error, version, reload } = useLoad<{ topics: TopicCoverage[] }>(`/authoring/coverage?subject=${subject}${level ? `&level=${level}` : ''}`);
  const topics = data?.topics ?? [];
  const current = topics.find((t) => t.topicId === picked);
  const shown = topics.filter((t) => !waitingOnly || toDo(t) > 0 || t === current);
  const waiting = topics.reduce((sum, t) => sum + toDo(t), 0);
  const pick = (t: TopicCoverage) => {
    setPicked(t.topicId);
    setTab(t.pending > 0 ? 'pending' : t.toCheck > 0 ? 'starter' : 'approved');
  };
  return (
    <div className="content">
      <section className="acard" aria-labelledby="pick-title">
        <div className="acard__head"><div><h2 id="pick-title">1. Pick a topic</h2><p className="acard__sub">A quiz needs at least {QUIZ_LENGTH} questions on its topic before students can take it.</p></div></div>
        <div className="pick">
          <div className="field"><label htmlFor="pick-subject">Subject</label><select id="pick-subject" value={subject} onChange={(e) => { setSubject(e.target.value); setPicked(null); }}>{curriculum.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div className="field"><label htmlFor="pick-level">Class</label><select id="pick-level" value={level} onChange={(e) => { setLevel(e.target.value); setPicked(null); }}><option value="">All classes</option>{curriculum.levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></div>
        </div>
        <label className="check"><input type="checkbox" checked={waitingOnly} onChange={(e) => setWaitingOnly(e.target.checked)} />Only topics with questions to check{data ? ` (${waiting.toLocaleString()} ${plural(waiting, 'question')})` : ''}</label>
        {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
        {!data && !error && <p className="empty" role="status">Loading topics…</p>}
        {data && shown.length === 0 && <p className="empty">{topics.length === 0 ? 'There are no topics for this subject and class.' : 'Nothing to check here. Untick the box above to see every topic.'}</p>}
        <ul className="topics" aria-label="Topics">
          {shown.map((t) => (
            <li key={t.topicId} className="topic" aria-current={t === current ? true : undefined}>
              <div>
                <div className="topic__name">{t.name}</div>
                <div className="topic__meta">
                  <span>{t.level}</span>
                  <span className={`chip ${t.quizReady ? 'chip--ok' : 'chip--warn'}`}><Icon name={t.quizReady ? 'i-check' : 'i-alert'} />{t.questions} in quizzes</span>
                  {t.toCheck > 0 && <span className="chip chip--warn"><Icon name="i-eye" />{t.toCheck} to check</span>}
                  {t.pending > 0 && <span className="chip">{t.pending} waiting</span>}
                  {!t.quizReady && <span>Needs {QUIZ_LENGTH - t.questions} more before students can take a quiz</span>}
                </div>
              </div>
              <button type="button" className="btn btn--secondary btn--sm" aria-label={`Choose ${t.name}, ${t.level}`} disabled={t === current} onClick={() => pick(t)}><span className="btn__label">{t === current ? 'Selected' : 'Choose'}</span></button>
            </li>
          ))}
        </ul>
      </section>
      {current && (
        <>
          <AddQuestions topic={current} onAdded={async () => { setTab('pending'); await reload(); }} />
          <Decide key={current.topicId} topic={current} tab={tab} setTab={setTab} version={version} onChanged={reload} />
        </>
      )}
    </div>
  );
}

export function QuestionBank() {
  useTitle('Question bank');
  const { data, error, reload } = useLoad<Curriculum>('/curriculum');
  return (
    <PageStyles sheets={[mathCss, questionsCss]}>
      <Main className="qbank" labelledBy="qbank-title">
        <div className="qbank__head">
          <div className="qbank__title"><h1 id="qbank-title" tabIndex={-1}>Question bank</h1><span className="powered"><Icon name="i-spark" />AI drafts, you decide</span></div>
          <p className="qbank__sub">Check the questions that came with M3taLearn, write your own, or ask AI for drafts. Nothing new reaches students until a teacher approves it.</p>
        </div>
        {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
        {!data && !error && <p className="status" role="status">Loading the question bank…</p>}
        {data && <Bank curriculum={data} />}
      </Main>
    </PageStyles>
  );
}
