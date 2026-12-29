import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, ApiError, messageOf, tzQuery } from '../lib/api';
import { calendarFile, taskLabel } from '../lib/calendar-file';
import { isoDay, parseDay } from '../lib/format';
import { localStore, tabStore } from '../lib/store';
import type { Availability, Plan, PlanDay, PlanSession } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import plannerCss from '../styles/planner.css?url';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-names';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const WEEKDAYS = [['Mon', 'Monday'], ['Tue', 'Tuesday'], ['Wed', 'Wednesday'], ['Thu', 'Thursday'], ['Fri', 'Friday'], ['Sat', 'Saturday'], ['Sun', 'Sunday']] as const;
/** On the hour from 5:00 to 21:00, the hours the planner accepts. */
const STARTS = Array.from({ length: 17 }, (_, i) => `${String(i + 5).padStart(2, '0')}:00`);
const LENGTHS = [[45, '45 minutes'], [60, '1 hour'], [90, '1 hour 30 minutes']] as const;
const TASK_ICON: Readonly<Record<PlanSession['tasks'][number]['kind'], IconName>> = { learn: 'i-book', questions: 'i-target', revision: 'i-loop' };
const PREFS = 'm3ta.planner.prefs';
const VARIATION = 'm3ta.planner.variation';
const DEFAULTS: Availability = { days: [1, 2, 3, 4, 5, 6], startTime: '16:00', sessionMinutes: 60 };

function savedPrefs(): Availability {
  try {
    const p = JSON.parse(localStore.get(PREFS) ?? '') as Availability;
    if (p.days.length > 0 && p.days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) && STARTS.includes(p.startTime) && LENGTHS.some(([n]) => n === p.sessionMinutes)) return p;
  } catch {
    /* nothing saved */
  }
  return DEFAULTS;
}

const clock = (time: string): string => time.replace(/^0/, '');
const shortDate = (iso: string): string => new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(parseDay(iso));
const sessionsOf = (plan: Plan): PlanSession[] => plan.days.flatMap((d) => d.sessions);

function Session({ s, saving, onToggle }: { s: PlanSession; saving: boolean; onToggle: () => void }) {
  return (
    <div className={`session${s.done ? ' session--done' : ''}`}>
      <p className="session__time"><Icon name="i-clock" /><span>{clock(s.start)}–{clock(s.end)}</span></p>
      <h4 className="session__topic">{s.topic}</h4>
      <p className="session__meta"><span className="tag">{s.subject}</span>{s.priority === 'high' && <span className="tag tag--focus">Weakest subject</span>}</p>
      <ul className="tasks">
        {s.tasks.map((t) => (
          <li key={t.kind} className="task"><Icon name={TASK_ICON[t.kind]} /><span className="task__label">{taskLabel(t)}</span>{t.kind === 'questions' && <span className="task__min">{t.minutes} min</span>}</li>
        ))}
      </ul>
      <div className="session__actions">
        <button type="button" className="btn btn--secondary btn--sm session__done" aria-pressed={s.done} aria-label={`Done: ${s.topic}, ${clock(s.start)}`} disabled={saving} onClick={onToggle}>
          <Icon name="i-check" /><span>{s.done ? 'Done' : 'Mark done'}</span>
        </button>
        <Link className="btn btn--ghost btn--sm" to={`/tutor?topic=${encodeURIComponent(s.topic)}`} aria-label={`Learn ${s.topic} with the AI Tutor`}>Learn it</Link>
        <Link className="btn btn--ghost btn--sm" to={`/quiz?topic=${encodeURIComponent(s.topicId)}`} aria-label={`Practise ${s.topic} with a quiz`}>Practise</Link>
      </div>
    </div>
  );
}

function Day({ day, today, saving, onToggle }: { day: PlanDay; today: string; saving: ReadonlySet<string>; onToggle: (s: PlanSession) => void }) {
  const rest = day.sessions.length === 0;
  const past = day.date < today;
  const now = day.date === today;
  return (
    <li className={`day${now ? ' day--today' : ''}${past ? ' day--past' : ''}${rest ? ' day--rest' : ''}`} aria-current={now ? 'date' : undefined}>
      <header className="day__head"><h3>{day.label}</h3><span className="day__date">{shortDate(day.date)}</span>{now && <span className="day__today">Today</span>}</header>
      {rest
        ? <p className="day__rest"><Icon name="i-moon" /><span>{past ? 'Nothing planned' : 'Rest day'}</span></p>
        : day.sessions.map((s) => <Session key={s.id} s={s} saving={saving.has(s.id)} onToggle={() => onToggle(s)} />)}
    </li>
  );
}

function Board({ plan, saving, onToggle }: { plan: Plan; saving: ReadonlySet<string>; onToggle: (s: PlanSession) => void }) {
  const today = isoDay(new Date());
  const all = sessionsOf(plan);
  const done = all.filter((s) => s.done).length;
  const last = plan.days.at(-1)?.date ?? plan.weekStart;
  return (
    <div className="board">
      <div className="board__head">
        <div>
          <h2 id="week-title" tabIndex={-1}>{plan.weekStart > today ? 'Next week' : 'This week'}</h2>
          <p className="board__sub">{shortDate(plan.weekStart)} to {shortDate(last)}. {plan.summary}</p>
        </div>
        <div className="board__progress">
          <span className="pill" aria-live="polite">{all.length === 0 ? 'Nothing planned' : `${done} of ${all.length} done`}</span>
          <div className="bar" aria-hidden="true"><span style={{ width: all.length === 0 ? '0%' : `${Math.round((done / all.length) * 100)}%` }} /></div>
        </div>
      </div>
      <ol className="days" aria-label="Your week">{plan.days.map((d) => <Day key={d.date} day={d} today={today} saving={saving} onToggle={onToggle} />)}</ol>
      {plan.reasons.length > 0 && (
        <section className="pcard why" aria-labelledby="why-title">
          <h2 id="why-title">Why this plan</h2>
          <ul className="why__list">{plan.reasons.map((r) => <li key={r}><Icon name="i-spark" /><span>{r}</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}

type View = 'loading' | 'ready' | { failed: 'load' | 'make'; message: string };

export function Planner() {
  useTitle('Study plan');
  const toast = useToast();
  const [view, setView] = useState<View>('loading');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [prefs, setPrefs] = useState(savedPrefs);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const board = useRef<HTMLDivElement>(null);
  const showBoard = useRef(false);

  const load = async (live: () => boolean = () => true) => {
    setView('loading');
    try {
      const current = await api<Plan>('GET', `/planner/current${tzQuery}`).catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 404) return null; // no plan yet
        throw error;
      });
      if (!live()) return;
      setPlan(current);
      if (current) setPrefs(current.constraints);
      setView('ready');
    } catch (error) {
      if (live()) setView({ failed: 'load', message: messageOf(error) });
    }
  };
  useEffect(() => {
    let live = true;
    void load(() => live);
    return () => {
      live = false;
    };
  }, []);
  // After making a plan, take keyboard and screen reader users to it.
  useEffect(() => {
    if (view !== 'ready' || !showBoard.current) return;
    showBoard.current = false;
    board.current?.querySelector<HTMLElement>('#week-title')?.focus();
    // On small screens the plan sits below the form.
    if (window.matchMedia('(max-width: 1100px)').matches) board.current?.scrollIntoView({ block: 'start' });
  }, [view]);

  const generate = async () => {
    if (busy) return;
    if (prefs.days.length === 0) return setProblem('Choose at least one study day.');
    localStore.set(PREFS, JSON.stringify(prefs));
    // Goes up by one each time, so asking again gives a different arrangement.
    const variation = Number(tabStore.get(VARIATION)) || 0;
    setBusy(true);
    setView('loading');
    try {
      const made = await api<Plan>('POST', `/planner/generate${tzQuery}`, { constraints: prefs, variation });
      tabStore.set(VARIATION, String((variation + 1) % 1000));
      setPlan(made);
      showBoard.current = true;
      setView('ready');
      toast(sessionsOf(made).length === 0 ? 'No study days are left for those times.' : 'Your plan is ready.');
    } catch (error) {
      setView({ failed: 'make', message: messageOf(error) });
    }
    setBusy(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void generate();
  };

  const mark = (id: string, done: boolean) => setPlan((p) => p && { ...p, days: p.days.map((d) => ({ ...d, sessions: d.sessions.map((s) => (s.id === id ? { ...s, done } : s)) })) });
  const toggle = async (s: PlanSession) => {
    mark(s.id, !s.done);
    setSaving((now) => new Set(now).add(s.id));
    try {
      await api('POST', `/planner/sessions/${encodeURIComponent(s.id)}`, { done: !s.done });
    } catch {
      mark(s.id, s.done);
      toast("We couldn't save that. Try again.");
    }
    setSaving((now) => new Set([...now].filter((id) => id !== s.id)));
  };

  const download = () => {
    if (!plan) return;
    const url = URL.createObjectURL(new Blob([calendarFile(plan)], { type: 'text/calendar;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `m3talearn-study-plan-${plan.weekStart}.ics`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast('Calendar file downloaded. Open it to add the sessions.');
  };

  const pick = (day: number) => {
    setProblem('');
    setPrefs({ ...prefs, days: prefs.days.includes(day) ? prefs.days.filter((d) => d !== day) : [...prefs.days, day].sort((a, b) => a - b) });
  };

  return (
    <PageStyles sheets={[plannerCss]}>
      <Main className="planner" labelledBy="planner-title">
        <div className="planner__head">
          <div>
            <div className="planner__title"><h1 id="planner-title" tabIndex={-1}>Study Planner</h1><span className="powered"><Icon name="i-spark" />Built from your quizzes</span></div>
            <p className="planner__sub">Say when you can study. You get a week that shows what to study, when and for how long, with the most time on your weakest topics.</p>
          </div>
          <div className="planner__tools">
            <button type="button" className="btn btn--secondary btn--sm" disabled={busy || view !== 'ready' || !plan || sessionsOf(plan).length === 0} onClick={download}><Icon name="i-download" /><span>Add to calendar</span></button>
          </div>
        </div>
        <div className="planner__layout">
          <form className="pcard prefs" noValidate aria-labelledby="prefs-title" onSubmit={submit}>
            <h2 id="prefs-title">Your availability</h2>
            <fieldset className="prefs__field">
              <legend>Study days</legend>
              <div className="daypick">
                {WEEKDAYS.map(([short, long], i) => (
                  <button key={long} type="button" className="daypick__btn" aria-label={long} aria-pressed={prefs.days.includes(i + 1)} disabled={busy} onClick={() => pick(i + 1)}>{short}</button>
                ))}
              </div>
            </fieldset>
            <div className="prefs__field">
              <label htmlFor="start-time">Start time</label>
              <select id="start-time" value={prefs.startTime} disabled={busy} onChange={(e) => setPrefs({ ...prefs, startTime: e.target.value })}>
                {(STARTS.includes(prefs.startTime) ? STARTS : [prefs.startTime, ...STARTS]).map((t) => <option key={t} value={t}>{clock(t)}</option>)}
              </select>
            </div>
            <div className="prefs__field">
              <label htmlFor="session-length">Session length</label>
              <select id="session-length" value={prefs.sessionMinutes} disabled={busy} onChange={(e) => setPrefs({ ...prefs, sessionMinutes: Number(e.target.value) })}>
                {LENGTHS.map(([n, label]) => <option key={n} value={n}>{label}</option>)}
              </select>
            </div>
            {problem && <p className="prefs__error" role="alert">{problem}</p>}
            <button type="submit" className={`btn btn--primary btn--block${busy ? ' is-loading' : ''}`} disabled={busy || view === 'loading'}>
              <Icon name="i-spark" /><span className="btn__label">{plan ? 'Make a new plan' : 'Make my plan'}</span><span className="btn__spinner" aria-hidden="true" />
            </button>
            {plan && <p className="prefs__note">A new plan replaces this one. Earlier days, and anything you have done today, stay as they are.</p>}
          </form>
          <section className="plan" aria-label="Your plan" ref={board}>
            {view === 'loading' && (
              <div className="plan__loading" aria-busy="true">
                <span className="sr-only" role="status">{busy ? 'Making your plan' : 'Loading your plan'}</span>
                <div className="skeleton skeleton--bar" />
                <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>
              </div>
            )}
            {typeof view === 'object' && <Notice onRetry={() => void (view.failed === 'make' ? generate() : load())}>{view.message}</Notice>}
            {view === 'ready' && !plan && (
              <div className="pcard empty">
                <div className="empty__icon" aria-hidden="true"><Icon name="i-calendar" /></div>
                <h2>No plan for this week yet</h2>
                <p>Pick your study days and a start time, then make your plan. You can change it whenever you like.</p>
              </div>
            )}
            {view === 'ready' && plan && <Board plan={plan} saving={saving} onToggle={(s) => void toggle(s)} />}
          </section>
        </div>
      </Main>
    </PageStyles>
  );
}
