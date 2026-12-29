import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, messageOf } from '../lib/api';
import { count, isoDay } from '../lib/format';
import type { AssignmentDetail, ClassAssignment, TopicChoice } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { dueText, endOfDay, StatusChip } from '../ui/Assignments';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { useToast } from '../ui/Toasts';

const inDays = (n: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
const SHOWN = 5;

function SetQuizForm({ path, onSet, onCancel }: { path: string; onSet: () => Promise<void>; onCancel: () => void }) {
  const { data, error, reload } = useLoad<{ topics: TopicChoice[] }>(`${path}/topics`);
  const toast = useToast();
  const [topicId, setTopicId] = useState('');
  const [due, setDue] = useState(() => inDays(7));
  const [note, setNote] = useState('');
  const [wrong, setWrong] = useState<{ topicId?: string; dueAt?: string; all?: string }>({});
  const [busy, setBusy] = useState(false);
  const topicBox = useRef<HTMLSelectElement>(null);
  const dateBox = useRef<HTMLInputElement>(null);
  useEffect(() => topicBox.current?.focus(), []);

  const topics = data?.topics ?? [];
  const oneSubject = new Set(topics.map((t) => t.subject)).size < 2;
  // Classes in school order (JSS 1 to SS 3), and by subject too for a form teacher.
  const group = (t: TopicChoice) => [t.level ?? 'Any class', ...(oneSubject ? [] : [t.subject])].join(' · ');
  const groups = [...new Set(topics.map(group))].sort();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const bad = { ...(topicId ? {} : { topicId: 'Choose a topic.' }), ...(due ? {} : { dueAt: 'Choose a due date.' }) };
    setWrong(bad);
    if (bad.topicId) return topicBox.current?.focus();
    if (bad.dueAt) return dateBox.current?.focus();
    setBusy(true);
    try {
      await api('POST', `${path}/assignments`, { topicId, dueAt: endOfDay(due), note: note.trim() });
      toast('Quiz set. Your students can see it now.');
      await onSet();
    } catch (e) {
      setWrong(e instanceof ApiError && (e.fields['topicId'] || e.fields['dueAt']) ? e.fields : { all: messageOf(e) });
      setBusy(false);
    }
  };
  if (error) return <Notice onRetry={() => void reload()}>{error.message}</Notice>;
  if (data && topics.length === 0) return <p className="acard__sub">No topic in this subject has enough questions for a quiz yet. Add some in the question bank first.</p>;
  return (
    <form className="asg__form" noValidate aria-label="Set a quiz" onSubmit={(e) => void submit(e)} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <div className="asg__grid">
        <div className="field">
          <label htmlFor="set-topic">Topic</label>
          <select ref={topicBox} id="set-topic" value={topicId} aria-invalid={wrong.topicId ? true : undefined} aria-describedby="set-topic-error" onChange={(e) => { setTopicId(e.target.value); setWrong({}); }}>
            <option value="">{data ? 'Choose a topic' : 'Loading topics…'}</option>
            {groups.map((g) => <optgroup key={g} label={g}>{topics.filter((t) => group(t) === g).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>)}
          </select>
          <p className="field__error" id="set-topic-error" role="alert">{wrong.topicId}</p>
        </div>
        <div className="field">
          <label htmlFor="set-due">Due by the end of</label>
          <input ref={dateBox} id="set-due" type="date" min={inDays(0)} max={inDays(364)} value={due} aria-invalid={wrong.dueAt ? true : undefined} aria-describedby="set-due-error" onChange={(e) => { setDue(e.target.value); setWrong({}); }} />
          <p className="field__error" id="set-due-error" role="alert">{wrong.dueAt}</p>
        </div>
      </div>
      <div className="field">
        <label htmlFor="set-note">Note to students (optional)</label>
        <input id="set-note" type="text" maxLength={300} autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <p className="field__error" role="alert">{wrong.all}</p>
      <div className="create__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">Set quiz</span></button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}><span className="btn__label">Cancel</span></button>
      </div>
    </form>
  );
}

function People({ id }: { id: string }) {
  const { data, error, reload } = useLoad<AssignmentDetail>(`/teacher/assignments/${encodeURIComponent(id)}`);
  if (error) return <Notice onRetry={() => void reload()}>{error.message}</Notice>;
  if (!data) return <p className="acard__sub" role="status">Loading students…</p>;
  if (data.students.length === 0) return <p className="acard__sub">Nobody was in the class before the due date.</p>;
  return (
    <ul className="asg__people">
      {data.students.map((s) => <li key={s.id}><span>{s.name}</span><StatusChip status={s.status} score={s.score} /></li>)}
    </ul>
  );
}

function Assignment({ a, onChanged }: { a: ClassAssignment; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [due, setDue] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const path = `/teacher/assignments/${encodeURIComponent(a.id)}`;
  const run = async (work: Promise<unknown>, said: string) => {
    setBusy(true);
    try {
      await work;
      toast(said);
      setDue(null);
      setOpen(false);
      await onChanged();
    } catch (e) {
      if (due === null) toast(messageOf(e));
      else setProblem(messageOf(e));
    }
    setBusy(false);
  };
  return (
    <li className="asg__item">
      <div className="asg__row">
        <div className="asg__info">
          <span className="asg__name">{a.topic}</span>
          <span className="asg__meta">{dueText(a.dueAt)} · {a.done} of {a.students} done</span>
          <span className="asg__bar" aria-hidden="true"><span style={{ width: `${a.students === 0 ? 0 : (a.done / a.students) * 100}%` }} /></span>
          {a.note && <p className="asg__note">{a.note}</p>}
        </div>
        <div className="asg__tools">
          <button type="button" className="btn btn--secondary btn--sm" aria-expanded={open} aria-label={`${open ? 'Hide' : 'See'} students for ${a.topic}`} onClick={() => setOpen(!open)}><span className="btn__label">{open ? 'Hide students' : 'See students'}</span></button>
          <button type="button" className="btn btn--ghost btn--sm" aria-expanded={due !== null} aria-label={`Change the due date of ${a.topic}`} onClick={() => { setDue(due === null ? (a.open ? isoDay(new Date(a.dueAt)) : inDays(7)) : null); setProblem(''); }}><span className="btn__label">Change date</span></button>
          <ConfirmButton small label="Remove" confirm="Press again to remove" name={a.topic} disabled={busy} onConfirm={() => void run(api('DELETE', path), `${a.topic} was removed. Students keep their results.`)} />
        </div>
      </div>
      {due !== null && (
        <form className="asg__due" noValidate onSubmit={(e) => { e.preventDefault(); if (due) void run(api('PUT', path, { dueAt: endOfDay(due) }), 'Due date changed.'); else setProblem('Choose a due date.'); }}>
          <div className="field"><label htmlFor={`due-${a.id}`}>New due date</label><input id={`due-${a.id}`} type="date" min={inDays(0)} max={inDays(364)} value={due} onChange={(e) => { setDue(e.target.value); setProblem(''); }} /></div>
          <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">Save date</span></button>
          <p className="field__error" role="alert">{problem}</p>
        </form>
      )}
      {open && <People id={a.id} />}
    </li>
  );
}

/** `version` changes when the class is read again, for example because someone came back to the tab. */
export function Assignments({ classPath, version }: { classPath: string; version: number }) {
  const { data, error, reload } = useLoad<{ assignments: ClassAssignment[] }>(`${classPath}/assignments`);
  const [setting, setSetting] = useState(false);
  const [all, setAll] = useState(false);
  const first = useRef(version);
  useEffect(() => {
    if (version !== first.current) void reload();
    first.current = version;
  }, [version, reload]);
  // Open ones first, the most urgent at the top; then the past ones, newest first.
  const list = data?.assignments ?? [];
  const sorted = [...list.filter((a) => a.open).reverse(), ...list.filter((a) => !a.open)];
  const open = list.filter((a) => a.open).length;
  return (
    <section className="acard" aria-labelledby="assignments-title">
      <header className="acard__head">
        <div><h3 id="assignments-title">Assignments</h3><p className="acard__sub">{list.length === 0 ? 'Set a quiz with a due date, and see who has done it' : `${count(open, 'quiz', 'quizzes')} open now`}</p></div>
        <button type="button" className="btn btn--secondary btn--sm" aria-expanded={setting} onClick={() => setSetting(!setting)}><Icon name="i-plus" /><span className="btn__label">Set a quiz</span></button>
      </header>
      {setting && <SetQuizForm path={classPath} onCancel={() => setSetting(false)} onSet={async () => { await reload(); setSetting(false); }} />}
      {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
      {!data && !error && <p className="acard__sub" role="status">Loading assignments…</p>}
      {sorted.length > 0 && <ul className="asg">{sorted.slice(0, all ? undefined : Math.max(SHOWN, open)).map((a) => <Assignment key={a.id} a={a} onChanged={reload} />)}</ul>}
      {!all && sorted.length > Math.max(SHOWN, open) && <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAll(true)}><span className="btn__label">Show all {sorted.length}</span></button>}
    </section>
  );
}
