import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { count } from '../lib/format';
import { ALL_SUBJECTS, type ClassPreview, type JoinedClass, type SetQuiz } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import assignmentsCss from '../styles/assignments.css?url';
import classesCss from '../styles/classes.css?url';
import { SetQuizzes } from '../ui/Assignments';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const CODE = /^[A-HJKMNP-Z2-9]{8}$/;
const compact = (text: string): string => text.toUpperCase().replace(/[\s-]/g, '');
const dashed = (code: string): string => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** Exactly what the server shows the teacher, said before the student agrees to it. */
function Shared({ subject }: { subject: string }) {
  const all = subject === ALL_SUBJECTS;
  return (
    <div className="share">
      <div className="share__col">
        <h3><Icon name="i-eye" />Your teacher will see</h3>
        <ul>
          <li>Your name</li>
          <li>{all ? 'Your quiz scores in every subject' : `Your ${subject} quiz scores`}</li>
          <li>{all ? 'Which topics you find hardest' : `Which ${subject} topics you find hardest`}</li>
          <li>Which quizzes they set you have done, and when</li>
          <li>{all ? 'When you last took a quiz' : `When you last took a ${subject} quiz`}</li>
        </ul>
      </div>
      <div className="share__col">
        <h3><Icon name="i-eye-off" />Your teacher will not see</h3>
        <ul>
          {!all && <li>Your results in other subjects</li>}
          <li>Your AI Tutor conversations</li>
          <li>Your notes and flashcards</li>
          <li>Your email or password</li>
        </ul>
      </div>
    </div>
  );
}

export function Classes() {
  useTitle('My classes');
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useLoad<{ classes: JoinedClass[] }>('/classes');
  const set = useLoad<{ assignments: SetQuiz[] }>('/assignments');
  const refresh = () => Promise.all([reload(), set.reload()]);
  // An invite link carries the code. It goes in the box, and the student decides.
  const [code, setCode] = useState(() => dashed(compact(params.get('code') ?? '').slice(0, 8)));
  const [problem, setProblem] = useState('');
  const [found, setFound] = useState<(ClassPreview & { code: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLElement>(null);

  useEffect(() => {
    if (params.has('code')) setParams({}, { replace: true });
  }, [params, setParams]);
  useEffect(() => {
    if (found) preview.current?.focus();
  }, [found]);

  const wrong = (text: string) => {
    setFound(null);
    setProblem(text);
    box.current?.focus();
  };
  const find = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const wanted = compact(code);
    if (!CODE.test(wanted)) return wrong('A class code has 8 letters and numbers, like K7MQ-4XPT.');
    setProblem('');
    setBusy(true);
    try {
      setFound({ ...(await api<ClassPreview>('POST', '/classes/preview', { code: wanted })), code: wanted });
    } catch (e) {
      wrong(e instanceof ApiError && e.status === 404 ? "We couldn't find a class with that code. Check it with your teacher." : messageOf(e));
    }
    setBusy(false);
  };
  const join = async () => {
    if (!found || busy) return;
    setBusy(true);
    try {
      const joined = await api<JoinedClass>('POST', '/classes/join', { code: found.code });
      setFound(null);
      setCode('');
      toast(`You joined ${joined.name}.`);
      await refresh();
    } catch (e) {
      wrong(messageOf(e));
    }
    setBusy(false);
  };
  const leave = async (c: JoinedClass) => {
    if (busy) return;
    setBusy(true);
    try {
      await api('DELETE', `/classes/${encodeURIComponent(c.id)}`);
      toast(`You left ${c.name}. Your teacher no longer sees your results.`);
      await refresh();
    } catch (e) {
      toast(messageOf(e));
    }
    setBusy(false);
  };

  return (
    <PageStyles sheets={[classesCss, assignmentsCss]}>
      <Main className="classes" labelledBy="classes-title">
        <div className="classes__head">
          <div className="classes__title"><h1 id="classes-title" tabIndex={-1}>My classes</h1><span className="powered"><Icon name="i-spark" />Join with a code</span></div>
          <p className="classes__sub">Your teacher gives you a code. Join, and they can help you where you need it most.</p>
        </div>
        {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
        <div className="content">
          <form className="card join" noValidate aria-labelledby="join-title" onSubmit={(e) => void find(e)}>
            <h2 id="join-title">Join a class</h2>
            <div className="join__row">
              <div className="field">
                <label htmlFor="code">Class code</label>
                <input
                  ref={box} id="code" type="text" maxLength={12} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="K7MQ-4XPT" value={code}
                  aria-invalid={problem ? true : undefined} aria-describedby="code-hint code-error"
                  onChange={(e) => { setCode(e.target.value); setProblem(''); setFound(null); }}
                />
                <p className="field__hint" id="code-hint">8 letters and numbers from your teacher. Dashes and spaces don't matter.</p>
                <p className="field__error" id="code-error" role="alert">{problem}</p>
              </div>
              <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">Find class</span><Icon name="i-arrow-right" /></button>
            </div>
          </form>
          {found && (
            <section ref={preview} className="card preview" aria-labelledby="preview-title" tabIndex={-1}>
              <p className="preview__kicker">Class found</p>
              <h2 id="preview-title">{found.name}</h2>
              <p className="preview__meta">{found.subject} · taught by {found.teacherName} · {count(found.studentCount, 'student')} so far</p>
              <Shared subject={found.subject} />
              <p className="preview__leave">You can leave the class at any time, and your teacher stops seeing your results.</p>
              <div className="preview__actions">
                <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void join()}><span className="btn__label">Join class</span></button>
                <button type="button" className="btn btn--ghost" onClick={() => { setFound(null); box.current?.focus(); }}><span className="btn__label">Not now</span></button>
              </div>
            </section>
          )}
          {set.error && <Notice onRetry={() => void set.reload()}>{set.error.message}</Notice>}
          {set.data && set.data.assignments.length > 0 && (
            <section className="card" aria-labelledby="set-title">
              <h2 id="set-title">Set by your teachers</h2>
              <SetQuizzes quizzes={set.data.assignments} action={(q) => <Link className="btn btn--primary btn--sm" to="/quiz" aria-label={`Go to the ${q.topic} quiz`}><span className="btn__label">Go to quiz</span><Icon name="i-arrow-right" /></Link>} />
            </section>
          )}
          <section className="card" aria-labelledby="joined-title">
            <h2 id="joined-title">Your classes</h2>
            {!data && !error && <p className="joined__empty" role="status">Loading your classes…</p>}
            {data?.classes.length === 0 && <p className="joined__empty">You haven't joined a class yet. Enter a code above when your teacher gives you one.</p>}
            <ul className="joined">
              {data?.classes.map((c) => (
                <li key={c.id} className="joined__item">
                  <div className="joined__info"><strong>{c.name}</strong><span className="joined__meta">{c.subject} · {c.teacherName} · joined {day.format(new Date(c.joinedAt))}</span></div>
                  <ConfirmButton small label="Leave class" confirm="Press again to leave" name={c.name} disabled={busy} onConfirm={() => void leave(c)} />
                </li>
              ))}
            </ul>
          </section>
        </div>
      </Main>
    </PageStyles>
  );
}
