import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { count } from '../lib/format';
import { ALL_SUBJECTS, type ClassDetail, type ClassInfo, type ClassStudent, type Curriculum } from '../lib/types';
import { useGrown } from '../lib/useGrown';
import { useLoad, useOnReturn } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import assignmentsCss from '../styles/assignments.css?url';
import teacherCss from '../styles/teacher.css?url';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-names';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';
import { Assignments } from './TeacherAssignments';

/** The server counts a student as struggling with a topic below this. */
const NEEDS_HELP_BELOW = 60;

/* ------------------------------------------------------------------ create */

function CreateClass({ onCreated, onCancel }: { onCreated: (made: { id: string; code: string }) => Promise<void>; onCancel: () => void }) {
  const { data, error, reload } = useLoad<Curriculum>('/curriculum');
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [wrong, setWrong] = useState<{ name?: string; subject?: string; all?: string }>({});
  const [busy, setBusy] = useState(false);
  const nameBox = useRef<HTMLInputElement>(null);
  const subjectBox = useRef<HTMLSelectElement>(null);
  useEffect(() => nameBox.current?.focus(), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const badName = name.trim().length < 2;
    setWrong({ ...(badName ? { name: 'Give the class a name of at least 2 characters.' } : {}), ...(subject ? {} : { subject: 'Choose a subject.' }) });
    if (badName) return nameBox.current?.focus();
    if (!subject) return subjectBox.current?.focus();
    setBusy(true);
    try {
      await onCreated(await api<{ id: string; code: string }>('POST', '/teacher/classes', { name: name.trim(), subject }));
    } catch (e) {
      setWrong(e instanceof ApiError && (e.fields['name'] || e.fields['subject']) ? e.fields : { all: messageOf(e) });
      setBusy(false);
    }
  };
  return (
    <form className="acard create" id="create" noValidate aria-labelledby="create-title" onSubmit={(e) => void submit(e)} onKeyDown={(e) => { if (e.key === 'Escape') onCancel(); }}>
      <h2 id="create-title">Create a class</h2>
      {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
      <div className="create__grid">
        <div className="field">
          <label htmlFor="class-name">Class name</label>
          <input ref={nameBox} id="class-name" type="text" maxLength={60} autoComplete="off" placeholder="SS 2 Gold Mathematics" value={name} aria-invalid={wrong.name ? true : undefined} aria-describedby="class-name-error" onChange={(e) => { setName(e.target.value); setWrong({}); }} />
          <p className="field__error" id="class-name-error" role="alert">{wrong.name}</p>
        </div>
        <div className="field">
          <label htmlFor="class-subject">Subject</label>
          <select ref={subjectBox} id="class-subject" value={subject} aria-invalid={wrong.subject ? true : undefined} aria-describedby="class-subject-hint class-subject-error" onChange={(e) => { setSubject(e.target.value); setWrong({}); }}>
            <option value="">{data ? 'Choose a subject' : 'Loading subjects…'}</option>
            {data?.subjects.map((s) => <option key={s.id}>{s.name}</option>)}
            {data && <option value={ALL_SUBJECTS}>All subjects (form teachers)</option>}
          </select>
          <p className="field__hint" id="class-subject-hint">You will only see results in this subject. It cannot be changed later.</p>
          <p className="field__error" id="class-subject-error" role="alert">{wrong.subject}</p>
        </div>
      </div>
      <p className="field__error" role="alert">{wrong.all}</p>
      <div className="create__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">Create class</span></button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}><span className="btn__label">Cancel</span></button>
      </div>
      <p className="create__note">You get a code to share. Students use it to join, and they see what you will be able to see before they do.</p>
    </form>
  );
}

/* ------------------------------------------------------------------ one class */

function JoinCode({ cls, onNewCode }: { cls: ClassDetail; onNewCode: () => void }) {
  const toast = useToast();
  const shown = useRef<HTMLParagraphElement>(null);
  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(done);
    } catch {
      // Some browsers refuse. Select the code so that Ctrl+C works.
      if (shown.current) window.getSelection()?.selectAllChildren(shown.current);
      toast('Copying is blocked here. The code is selected: press Ctrl+C.');
    }
  };
  return (
    <section className="acard joincode" aria-labelledby="joincode-title">
      <div>
        <h3 id="joincode-title">Join code</h3>
        <p className="joincode__code" ref={shown}>{cls.code}</p>
        <p className="joincode__hint">Students open My classes and enter this code.</p>
      </div>
      <div className="joincode__actions">
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => void copy(cls.code, 'Join code copied.')}><Icon name="i-copy" /><span className="btn__label">Copy code</span></button>
        <button type="button" className="btn btn--secondary btn--sm" onClick={() => void copy(`${window.location.origin}/classes?code=${cls.code}`, 'Invite link copied.')}><Icon name="i-link" /><span className="btn__label">Copy invite link</span></button>
        <ConfirmButton small label="New code" confirm="Press again: the old code stops working" onConfirm={onNewCode} />
      </div>
    </section>
  );
}

function Heads({ cls }: { cls: ClassDetail }) {
  const { studentCount, minForStats, classAverage, weakTopic, strongTopic } = cls.summary;
  const scored = cls.students.filter((s) => s.average !== null).length;
  const waiting = studentCount < minForStats
    ? `Class results appear once ${minForStats} students have joined (${studentCount} so far), so that one student does not stand in for the whole class.`
    : classAverage === null
      ? `Class results appear after the first ${cls.subject === ALL_SUBJECTS ? '' : `${cls.subject} `}quiz.`
      : !weakTopic && `Weakest and strongest topics appear once at least ${minForStats} students have taken quizzes on the same two topics.`;
  return (
    <>
      <section className="heads" aria-label="Class results">
        <article className="head head--avg"><h3>Class average</h3><p className="head__value">{classAverage === null ? '–' : `${classAverage}%`}</p><p className="head__note">{classAverage !== null && `from ${count(scored, 'student')} with a score`}</p></article>
        <article className="head head--weak"><h3>Weakest topic</h3><p className="head__value head__value--name">{weakTopic?.name ?? '–'}</p><p className="head__note">{weakTopic && `${weakTopic.average}% right · ${count(weakTopic.belowCount, 'student')} below ${NEEDS_HELP_BELOW}%`}</p></article>
        <article className="head head--strong"><h3>Strongest topic</h3><p className="head__value head__value--name">{strongTopic?.name ?? '–'}</p><p className="head__note">{strongTopic && `${strongTopic.average}% right`}</p></article>
      </section>
      {waiting && <p className="heads__wait">{waiting}</p>}
    </>
  );
}

function Topics({ cls }: { cls: ClassDetail }) {
  const grown = useGrown();
  if (cls.topics.length === 0) return null;
  return (
    <section className="acard" aria-labelledby="topics-title">
      <header className="acard__head"><div><h3 id="topics-title">Topics, weakest first</h3><p className="acard__sub">How many questions the class gets right on each topic</p></div></header>
      <ul className="topics">
        {cls.topics.map((t) => {
          const weak = t.name === cls.summary.weakTopic?.name;
          return (
            <li key={`${t.name} ${t.attempted}`} className="topic">
              <span className="topic__name">{t.name}{weak && <span className="tag tag--weak">Weakest</span>}{t.name === cls.summary.strongTopic?.name && <span className="tag tag--strong">Strongest</span>}</span>
              <span className="meter" aria-hidden="true"><span className={`meter__fill${weak ? ' meter__fill--weak' : ''}`} style={{ width: grown ? `${t.average}%` : '0%' }} /></span>
              <span className="topic__avg">{t.average}%</span>
              <span className="topic__below">{t.belowCount} of {t.attempted} below {NEEDS_HELP_BELOW}%</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const STATUS: Readonly<Record<ClassStudent['status'], { text: string; icon: IconName; rank: number }>> = {
  attention: { text: 'Needs attention', icon: 'i-alert', rank: 0 },
  inactive: { text: 'Inactive', icon: 'i-clock', rank: 1 },
  new: { text: 'Just joined', icon: 'i-plus', rank: 2 },
  on_track: { text: 'On track', icon: 'i-check', rank: 3 },
};
const TREND = { up: 'rising', down: 'falling', flat: 'steady' } as const;
const needsHelp = (s: ClassStudent): boolean => s.status === 'attention' || s.status === 'inactive';
const lastQuiz = (days: number | null): string => (days === null ? 'Never' : days === 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`);

type SortKey = 'name' | 'average' | 'weak' | 'active' | 'status';
const COLUMNS: readonly [SortKey, string][] = [['name', 'Student'], ['average', 'Average'], ['weak', 'Weakest topic'], ['active', 'Last quiz'], ['status', 'Status']];
/** Students without a value go last, whichever way the column is sorted. */
export function sortStudents(students: readonly ClassStudent[], key: SortKey, dir: 1 | -1): ClassStudent[] {
  const value = (s: ClassStudent): string | number | null =>
    key === 'name' ? s.name : key === 'average' ? s.average : key === 'weak' ? s.weakestTopic : key === 'active' ? s.lastActiveDays : STATUS[s.status].rank;
  return [...students].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    if (x === null || y === null) return x === y ? a.name.localeCompare(b.name) : x === null ? 1 : -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir || a.name.localeCompare(b.name);
  });
}

function Students({ cls, onRemove }: { cls: ClassDetail; onRemove: (s: ClassStudent) => void }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'status', dir: 1 });
  const [only, setOnly] = useState(false);
  const needing = cls.students.filter(needsHelp).length;
  const filtered = only && needing > 0;
  const rows = sortStudents(cls.students.filter((s) => !filtered || needsHelp(s)), sort.key, sort.dir);
  return (
    <section className="acard" aria-labelledby="students-title">
      <header className="acard__head">
        <div><h3 id="students-title">Students</h3><p className="acard__sub">{cls.students.length === 0 ? 'Nobody has joined yet' : `${count(cls.students.length, 'student')}${needing > 0 ? ` · ${needing} ${needing === 1 ? 'needs' : 'need'} attention` : ''}`}</p></div>
        {needing > 0 && <label className="check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />Needs attention only ({needing})</label>}
      </header>
      {cls.students.length === 0 ? <p className="acard__sub">Share the code {cls.code}. Students appear here as they join.</p> : (
        <div className="table-wrap" role="region" aria-label="Students table" tabIndex={0}>
          <table className="students">
            <thead>
              <tr>
                {COLUMNS.map(([key, label]) => (
                  <th key={key} scope="col" aria-sort={sort.key !== key ? 'none' : sort.dir === 1 ? 'ascending' : 'descending'}>
                    <button type="button" className="sortbtn" onClick={() => setSort({ key, dir: sort.key === key && sort.dir === 1 ? -1 : 1 })}>{label}{sort.key === key && <Icon name={sort.dir === 1 ? 'i-up' : 'i-down'} />}</button>
                  </th>
                ))}
                <th scope="col"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className={`row row--${s.status}`}>
                  <th scope="row">{s.name}</th>
                  <td>{s.average === null ? 'No score yet' : <><strong className="avg">{s.average}%</strong><span className={`trend trend--${s.trend}`}><Icon name={`i-${s.trend}`} /><span className="sr-only">{TREND[s.trend]}</span></span></>}</td>
                  <td>{s.weakestTopic ?? '–'}</td>
                  <td>{lastQuiz(s.lastActiveDays)}</td>
                  <td><span className={`chip chip--${s.status}`}><Icon name={STATUS[s.status].icon} />{STATUS[s.status].text}</span>{s.reason && <span className="reason">{s.reason}</span>}</td>
                  <td><ConfirmButton small label="Remove" confirm="Press again to remove" name={s.name} onConfirm={() => onRemove(s)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ClassView({ id, onChanged, onDeleted }: { id: string; onChanged: () => void; onDeleted: () => void }) {
  const path = `/teacher/classes/${encodeURIComponent(id)}`;
  const { data: cls, error, version, reload } = useLoad<ClassDetail>(path);
  const toast = useToast();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  useOnReturn(useCallback(() => void reload(), [reload]));

  const run = async (work: () => Promise<string>) => {
    try {
      toast(await work());
      onChanged();
      await reload();
    } catch (e) {
      toast(messageOf(e));
    }
  };
  const rename = async (event: FormEvent) => {
    event.preventDefault();
    const name = renaming?.trim() ?? '';
    if (name.length < 2) return setProblem('Give the class a name of at least 2 characters.');
    await run(async () => {
      await api('PUT', path, { name });
      setRenaming(null);
      return 'Class renamed.';
    });
  };
  const remove = async () => {
    try {
      await api('DELETE', path);
      toast(`${cls?.name ?? 'The class'} was deleted.`);
      onDeleted();
    } catch (e) {
      toast(messageOf(e));
    }
  };

  if (error) return <Notice onRetry={() => void reload()}>{error.message}</Notice>;
  if (!cls) return <div aria-busy="true"><span className="sr-only" role="status">Loading the class</span><div className="skeleton" /></div>;
  return (
    <section className="class" aria-labelledby="class-title">
      <header className="class__head">
        <div><h2 id="class-title">{cls.name}</h2><p className="class__meta">{cls.subject} · {count(cls.summary.studentCount, 'student')}</p></div>
        <div className="class__tools">
          <button type="button" className="btn btn--ghost btn--sm" aria-expanded={renaming !== null} onClick={() => { setRenaming(renaming === null ? cls.name : null); setProblem(''); }}><span className="btn__label">Rename</span></button>
          <ConfirmButton small label="Delete class" confirm="Press again to delete for everyone" onConfirm={() => void remove()} />
        </div>
      </header>
      {renaming !== null && (
        <form className="acard rename" noValidate onSubmit={(e) => void rename(e)}>
          <div className="field">
            <label htmlFor="rename">New class name</label>
            <input id="rename" type="text" maxLength={60} autoComplete="off" autoFocus value={renaming} aria-invalid={problem ? true : undefined} aria-describedby="rename-error" onChange={(e) => { setRenaming(e.target.value); setProblem(''); }} />
            <p className="field__error" id="rename-error" role="alert">{problem}</p>
          </div>
          <button type="submit" className="btn btn--primary"><span className="btn__label">Save name</span></button>
        </form>
      )}
      <JoinCode cls={cls} onNewCode={() => void run(async () => { await api('POST', `${path}/code`); return 'New code ready. The old one no longer works.'; })} />
      <Heads cls={cls} />
      <Assignments classPath={path} version={version} />
      <Topics cls={cls} />
      <Students cls={cls} onRemove={(s) => void run(async () => { await api('DELETE', `${path}/students/${encodeURIComponent(s.id)}`); return `${s.name} was removed. Make a new code if they should not rejoin.`; })} />
      <p className="privacy"><Icon name="i-lock" /><span>You can see each student's {cls.subject === ALL_SUBJECTS ? '' : `${cls.subject} `}quiz scores, weak topics, when they last took a quiz, and which quizzes you set they have done. Students are told this before they join. You never see their AI Tutor chats, notes or flashcards{cls.subject === ALL_SUBJECTS ? '' : ', or their results in other subjects'}.</span></p>
    </section>
  );
}

/* ------------------------------------------------------------------ the page */

export function Teacher() {
  useTitle('Teacher dashboard');
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useLoad<{ classes: ClassInfo[] }>('/teacher/classes');
  const [creating, setCreating] = useState(false);
  const classes = data?.classes ?? [];
  const current = classes.find((c) => c.id === params.get('class')) ?? classes[0];
  const refresh = useCallback(() => void reload(), [reload]);
  useOnReturn(refresh);

  const created = async (made: { id: string; code: string }) => {
    await reload();
    setParams({ class: made.id });
    setCreating(false);
    toast(`Class created. Share the code ${made.code} with your students.`);
  };
  return (
    <PageStyles sheets={[teacherCss, assignmentsCss]}>
      <Main className="teacher" labelledBy="teacher-title">
        <div className="teacher__head">
          <div>
            <div className="teacher__title"><h1 id="teacher-title" tabIndex={-1}>Teacher dashboard</h1><span className="powered"><Icon name="i-spark" />Live from your students' quizzes</span></div>
            <p className="teacher__sub">Create a class, share its code, and see how your students are doing.</p>
          </div>
          {classes.length > 0 && <button type="button" className="btn btn--primary" aria-expanded={creating} onClick={() => setCreating(!creating)}><Icon name="i-plus" /><span className="btn__label">New class</span></button>}
        </div>
        {error && <Notice onRetry={refresh}>{error.message}</Notice>}
        {!data && !error && <div aria-busy="true"><span className="sr-only" role="status">Loading your classes</span><div className="skeleton skeleton--bar" /><div className="skeleton" /></div>}
        {data && (
          <div className="content">
            {creating && <CreateClass onCreated={created} onCancel={() => setCreating(false)} />}
            {classes.length > 1 && (
              <div className="tabs__list" role="group" aria-label="Your classes">
                {classes.map((c) => (
                  <button key={c.id} type="button" className="tab" aria-pressed={c === current} onClick={() => setParams({ class: c.id })}><span className="tab__name">{c.name}</span><span className="tab__count">{count(c.studentCount, 'student')}</span></button>
                ))}
              </div>
            )}
            {current && <ClassView key={current.id} id={current.id} onChanged={refresh} onDeleted={() => { setParams({}); refresh(); }} />}
            {!current && !creating && (
              <section className="acard empty-card" aria-labelledby="no-classes-title">
                <h2 id="no-classes-title">You have no classes yet</h2>
                <p>Create your first class to get a join code for your students.</p>
                <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}><span className="btn__label">Create a class</span></button>
              </section>
            )}
          </div>
        )}
      </Main>
    </PageStyles>
  );
}
