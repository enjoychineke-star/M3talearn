import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, messageOf, tzQuery } from '../lib/api';
import { duration, firstName, greeting, parseDay, plural, reducedMotion, signed } from '../lib/format';
import type { Dashboard as Data, DayMinutes, FocusItem, Practice, Subject, SetQuiz } from '../lib/types';
import { useGrown } from '../lib/useGrown';
import { useLoad, useOnReturn } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import assignmentsCss from '../styles/assignments.css?url';
import dashboardCss from '../styles/dashboard.css?url';
import { dueText } from '../ui/Assignments';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-names';
import { PageStyles } from '../ui/PageStyles';
import { Cube, LogoScene } from '../ui/Scene';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const STALE_MS = 60_000;
const RING = 2 * Math.PI * 26;
const order = (i: number): CSSProperties => ({ '--i': String(i) }) as CSSProperties;

/** Counts up to a number the first time it is shown. */
function useCount(to: number): number {
  const [value, setValue] = useState(() => (reducedMotion() ? to : 0));
  const from = useRef(0);
  useEffect(() => {
    if (reducedMotion()) return setValue(to);
    const start = performance.now();
    const base = from.current;
    let raf = requestAnimationFrame(function step(now) {
      const t = Math.min((now - start) / 1100, 1);
      const at = base + (to - base) * (1 - (1 - t) ** 3);
      from.current = at;
      setValue(t < 1 ? at : to);
      if (t < 1) raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return value;
}

function Delta({ value, text, rest }: { value: number; text: string; rest: string }) {
  return <p className="tile__delta">{value === 0 ? `No change ${rest}` : <><span className={value > 0 ? 'up' : 'down'}>{text}</span> {rest}</>}</p>;
}

function Tile({ icon, title, i, className = '', children, aside }: { icon: IconName; title: string; i: number; className?: string; children: ReactNode; aside?: ReactNode }) {
  const [tilt, setTilt] = useState<CSSProperties | null>(null);
  const onMove = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'mouse' || reducedMotion()) return;
    const r = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - r.left;
    const y = event.clientY - r.top;
    setTilt({ '--ry': `${((x / r.width - 0.5) * 9).toFixed(2)}deg`, '--rx': `${((0.5 - y / r.height) * 9).toFixed(2)}deg`, '--mx': `${x}px`, '--my': `${y}px` } as CSSProperties);
  };
  const body = <><header className="tile__head"><Icon name={icon} /><h2>{title}</h2></header>{children}</>;
  return (
    <article className={`tile tilt ${className}${tilt ? ' is-tilting' : ''}`} style={{ ...order(i), ...tilt }} onPointerMove={onMove} onPointerLeave={() => setTilt(null)}>
      {aside ? <><div className="tile__body">{body}</div>{aside}</> : body}
    </article>
  );
}

function PracticeTile({ p, i }: { p: Practice; i: number }) {
  const shown = useCount(p.average ?? 0);
  const left = p.quizzesNeeded - p.quizzes;
  return (
    <Tile icon="i-cap" title={p.exam ? `${p.exam} practice` : 'Practice score'} i={i}>
      <p className="tile__value">{p.average === null ? <span>–</span> : <><span>{Math.round(shown)}</span><small>%</small></>}</p>
      <p className="tile__delta">{p.average === null ? `${left} more ${plural(left, 'quiz', 'quizzes')} to see your average` : 'Average of your latest quizzes'}</p>
      <p className="tile__auto">{p.topicsPractised} of {p.topicsTotal} topics practised</p>
    </Tile>
  );
}

function Stats({ data, i }: { data: Data; i: number }) {
  const streak = useCount(data.streak.days);
  const minutes = useCount(data.studyToday.minutes);
  const confidence = useCount(data.confidence.percent);
  const grown = useGrown();
  const { deltaWeek } = data.streak;
  const { deltaMinutes } = data.studyToday;
  return (
    <section className="stats" aria-label="Your numbers today">
      <Tile icon="i-flame" title="Current streak" i={i}>
        <p className="tile__value"><span>{Math.round(streak)}</span><small>{plural(data.streak.days, 'day')}</small></p>
        <Delta value={deltaWeek} text={`${signed(deltaWeek)} ${plural(deltaWeek, 'day')}`} rest="from last week" />
      </Tile>
      <Tile icon="i-clock" title="Today's study time" i={i + 1}>
        <p className="tile__value"><span>{duration(minutes)}</span></p>
        <Delta value={deltaMinutes} text={`${deltaMinutes < 0 ? '\u2212' : '+'}${duration(Math.abs(deltaMinutes))}`} rest="from yesterday" />
      </Tile>
      <PracticeTile p={data.practice} i={i + 2} />
      <Tile
        icon="i-star" title="Confidence" i={i + 3} className="tile--ring"
        aside={
          <svg className="ring" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
            <circle className="ring__track" cx="32" cy="32" r="26" />
            <circle className="ring__value" cx="32" cy="32" r="26" style={{ strokeDashoffset: RING * (1 - (grown ? data.confidence.percent : 0) / 100) }} />
          </svg>
        }
      >
        <p className="tile__value"><span>{Math.round(confidence)}</span><small>%</small></p>
        <Delta value={data.confidence.delta} text={`${signed(data.confidence.delta)}%`} rest={data.confidence.deltaLabel} />
        <p className="tile__auto">Updated automatically after every <Link to="/quiz">quiz</Link></p>
      </Tile>
    </section>
  );
}

const tutorLink = (topic: string): string => `/tutor?topic=${encodeURIComponent(topic)}`;

function Focus({ items, weakest, i, onTick }: { items: FocusItem[]; weakest: Subject | undefined; i: number; onTick: (item: FocusItem) => void }) {
  const total = items.reduce((sum, f) => sum + f.minutes, 0);
  const done = items.filter((f) => f.done);
  const doneMinutes = done.reduce((sum, f) => sum + f.minutes, 0);
  const aimed = weakest ? items.filter((f) => f.subject === weakest.name).length : 0;
  return (
    <section className="card focus" aria-labelledby="focus-title" style={order(i)}>
      <header className="card__head">
        <div>
          <h2 id="focus-title">Today's focus</h2>
          <p className="card__sub">
            {items.length ? `${duration(total)} planned` : 'Nothing planned yet'}
            {weakest && aimed > 0 && `. ${aimed} of ${items.length} ${items.length === 1 ? 'topic targets' : 'topics target'} ${weakest.name}, your weakest subject.`}
          </p>
        </div>
        <span className="pill" aria-live="polite">{items.length ? `${done.length} of ${items.length} done` : ''}</span>
      </header>
      <ul className="focus__list">
        {items.length === 0 && <li className="empty">No topics for today yet. Take a quiz to get started.</li>}
        {items.map((item) => (
          <li key={item.id} className="focus-item">
            <button type="button" className="focus-item__btn" aria-pressed={item.done} aria-label={`${item.topic}, ${item.subject}, ${duration(item.minutes)}. Mark as ${item.done ? 'not done' : 'done'}`} onClick={() => onTick(item)}>
              <span className="focus-item__check"><Icon name="i-check" /></span>
              <span><span className="focus-item__name">{item.topic}</span><span className="focus-item__subject">{item.subject}</span></span>
              <span className="focus-item__time">{duration(item.minutes)}</span>
            </button>
            <Link className="focus-item__ask" to={tutorLink(item.topic)} aria-label={`Ask the AI Tutor to explain ${item.topic}`}><Icon name="i-tutor" /><span>Ask tutor</span></Link>
          </li>
        ))}
      </ul>
      <div className="focus__progress" aria-hidden="true"><span style={{ width: total ? `${Math.round((doneMinutes / total) * 100)}%` : '0%' }} /></div>
      <Link className="focus__plan" to="/plan"><Icon name="i-calendar" /><span>Open your study plan</span></Link>
    </section>
  );
}

function Subjects({ subjects, i }: { subjects: Subject[]; i: number }) {
  const grown = useGrown();
  const tried = subjects.filter((s) => s.tried).sort((a, b) => b.score - a.score);
  const rows = [...tried, ...subjects.filter((s) => !s.tried)];
  return (
    <section className="card subjects" aria-labelledby="subjects-title" style={order(i)}>
      <header className="card__head"><div><h2 id="subjects-title">Subject performance</h2><p className="card__sub">Average quiz score by subject</p></div></header>
      <ul className="bars">
        {rows.map((s) => (
          <li key={s.name} className="bar-row">
            <div className="bar-row__top">
              <span className="bar-row__name">{s.name}</span>
              {tried.length > 1 && s === tried[0] && <span className="chip chip--strong"><Icon name="i-trend-up" />Strongest</span>}
              {tried.length > 1 && s === tried.at(-1) && <span className="chip chip--weak"><Icon name="i-trend-down" />Weakest</span>}
              <span className="bar-row__score">{s.tried ? `${Math.round(s.score)}%` : 'Not tried yet'}</span>
            </div>
            <div className="bar-row__track" aria-hidden="true"><span style={{ width: grown && s.tried ? `${s.score}%` : '0%' }} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const dayLabel = (day: DayMinutes): string => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).format(parseDay(day.date));

/** Seven 3D columns, one per day, sized to the space there is. */
function Chart({ days }: { days: DayMinutes[] }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [tip, setTip] = useState<{ x: number; y: number; day: DayMinutes } | null>(null);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    setRoom(el.clientWidth);
    const watch = new ResizeObserver(() => setRoom((now) => (Math.abs(el.clientWidth - now) < 8 ? now : el.clientWidth)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const width = Math.min(Math.max(room - 72, 260), 600);
  const height = 190;
  const scale = Math.max(240, Math.ceil(Math.max(...days.map((d) => d.minutes), 1) / 60) * 60);
  const col = width / days.length;
  const bar = Math.min(24, Math.floor(col * 0.52));
  return (
    <div className="chart3d-wrap" ref={wrap}>
      <div className="chart3d-stage">
        <div className="chart3d" role="group" aria-label="Minutes studied per day" style={{ width, height }}>
          {room > 0 && (
            <>
              <div className="c3-wall" aria-hidden="true">
                {Array.from({ length: scale / 60 + 1 }, (_, hour) => (
                  <div key={hour} className="c3-line" style={{ bottom: ((hour * 60) / scale) * height }}>{hour > 0 && <span>{hour}h</span>}</div>
                ))}
              </div>
              <div className="c3-plate" style={{ left: -8 }} aria-hidden="true"><Cube w={width + 16} h={12} d={70} className="cube--plate" /></div>
              {days.map((day, i) => {
                const today = i === days.length - 1;
                const h = Math.max(3, (day.minutes / scale) * height);
                const cx = (i + 0.5) * col;
                return (
                  <div key={day.date} style={{ display: 'contents' }}>
                    <div className="c3-bar" aria-hidden="true" style={{ ...order(i), left: cx - bar / 2, width: bar, height: h }}><Cube w={bar} h={h} d={bar} className={today ? 'cube--accent' : 'cube--slate'} /></div>
                    {today && <div className="c3-value" aria-hidden="true" style={{ left: cx, bottom: h + 14, transform: `translateX(-50%) translateZ(${bar / 2 + 4}px)` }}>{duration(day.minutes)}</div>}
                    <div className={`c3-day${today ? ' is-today' : ''}`} aria-hidden="true" style={{ left: i * col, width: col, transform: 'translateZ(36px)' }}>
                      <b>{new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(parseDay(day.date))}</b>{parseDay(day.date).getDate()}
                    </div>
                    <button
                      type="button" className="c3-hit" aria-label={`${dayLabel(day)}: ${duration(day.minutes)}`}
                      style={{ left: i * col, width: col, height, transform: `translateZ(${bar / 2 + 6}px)` }}
                      onPointerMove={(e) => setTip({ x: e.clientX, y: e.clientY, day })}
                      onPointerLeave={() => setTip(null)}
                      onFocus={(e) => { const r = e.currentTarget.getBoundingClientRect(); setTip({ x: r.left + r.width / 2, y: r.top + r.height * 0.35, day }); }}
                      onBlur={() => setTip(null)}
                    />
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
      {tip && (
        <div className="tip" style={{ left: Math.min(Math.max(8, tip.x - 55), window.innerWidth - 130), top: tip.y < 90 ? tip.y + 18 : tip.y - 70 }}>
          <span className="tip__value">{duration(tip.day.minutes)}</span><span className="tip__label">{dayLabel(tip.day)}</span>
        </div>
      )}
    </div>
  );
}

function Weekly({ days, i }: { days: DayMinutes[]; i: number }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const total = days.reduce((sum, d) => sum + d.minutes, 0);
  return (
    <section className="card weekly" aria-labelledby="weekly-title" style={order(i)}>
      <header className="card__head">
        <div><h2 id="weekly-title">Study time, last 7 days</h2><p className="card__sub">{duration(total)} in total, {duration(total / days.length)} a day on average</p></div>
        <div className="seg" role="group" aria-label="Chart view">
          <button type="button" aria-pressed={view === 'chart'} onClick={() => setView('chart')}>Chart</button>
          <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}>Table</button>
        </div>
      </header>
      {view === 'chart' ? <Chart days={days} /> : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">Study time per day for the last 7 days</caption>
            <thead><tr><th scope="col">Day</th><th scope="col">Study time</th></tr></thead>
            <tbody>{days.map((d) => <tr key={d.date}><td>{dayLabel(d)}</td><td>{duration(d.minutes)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Extremes({ data, i }: { data: Data; i: number }) {
  const grown = useGrown();
  const tried = data.subjects.filter((s) => s.tried).sort((a, b) => b.score - a.score);
  const strong = tried[0];
  const weak = tried.at(-1);
  // With one subject tried there is nothing to compare, and calling it both best and worst would be silly.
  if (!strong || !weak || strong === weak) return null;
  const gap = Math.round(strong.score - weak.score);
  const aimed = data.focus.filter((f) => f.subject === weak.name && !f.done);
  return (
    <>
      <section className="card extreme extreme--weak" aria-labelledby="weak-title" style={order(i)}>
        <header className="extreme__tag"><Icon name="i-trend-down" /><span>Needs attention</span></header>
        <h2 id="weak-title">Weakest subject</h2>
        <p className="extreme__name">{weak.name}</p>
        <div className="meter" aria-hidden="true"><span style={{ width: grown ? `${weak.score}%` : '0%' }} /></div>
        <p className="extreme__meta">
          {Math.round(weak.score)}% average quiz score, {gap} {plural(gap, 'point')} behind {strong.name}.
          {aimed.length > 0 && ` ${aimed.length} of today's ${aimed.length === 1 ? 'topic is' : 'topics are'} aimed at it.`}
        </p>
        <Link className="extreme__cta" to={tutorLink(aimed[0]?.topic ?? weak.name)}><Icon name="i-tutor" /><span>Strengthen {weak.name} with the AI Tutor</span></Link>
      </section>
      <section className="card extreme extreme--strong" aria-labelledby="strong-title" style={order(i + 1)}>
        <header className="extreme__tag"><Icon name="i-trend-up" /><span>Going strong</span></header>
        <h2 id="strong-title">Strongest subject</h2>
        <p className="extreme__name">{strong.name}</p>
        <div className="meter" aria-hidden="true"><span style={{ width: grown ? `${strong.score}%` : '0%' }} /></div>
        <p className="extreme__meta">{Math.round(strong.score)}% average quiz score. Your best subject, so a short weekly quiz keeps it sharp.</p>
      </section>
    </>
  );
}

/** A reminder of quizzes a teacher has set. If it cannot be read, Quizzes and My classes say so. */
function SetByTeacher() {
  const { data, reload } = useLoad<{ assignments: SetQuiz[] }>('/assignments');
  useOnReturn(useCallback(() => void reload(), [reload]));
  const left = data?.assignments.filter((a) => a.doneAt === null && a.ready) ?? [];
  const [next] = left;
  if (!next) return null;
  return (
    <Link className="asg-nudge" to="/quiz">
      <Icon name="i-class" />
      <span>{left.length === 1 ? `Your teacher set a quiz on ${next.topic}.` : `You have ${left.length} quizzes set by your teachers.`}<small>{left.length === 1 ? '' : `${next.topic}: `}{dueText(next.dueAt)}</small></span>
      <Icon name="i-arrow-right" />
    </Link>
  );
}

function Loaded({ data, onTick }: { data: Data; onTick: (item: FocusItem) => void }) {
  const hello = `${greeting(new Date())}, ${firstName(data.student.name)}`;
  useTitle(hello);
  const left = data.focus.filter((f) => !f.done).length;
  const { days } = data.streak;
  const finished = data.focus.length > 0 && left === 0;
  const streak = days > 0 ? `You're on a ${days}-day streak.` : 'Finish one quiz today to start a streak.';
  const tried = data.subjects.filter((s) => s.tried).sort((a, b) => a.score - b.score);
  const ranked = tried.length > 1; // one subject alone is neither the best nor the worst
  const weakest = ranked ? tried[0] : undefined;
  return (
    <div className="is-ready">
      <div className="dash">
        <section className="hello" aria-labelledby="hello-title" style={order(0)}>
          <div>
            <h1 id="hello-title" tabIndex={-1}>{hello}</h1>
            <p className="hello__sub">{finished ? `Everything planned for today is done.${days > 0 ? ` Your ${days}-day streak is safe.` : ''}` : `${streak}${left > 0 ? ` ${left} ${plural(left, 'topic')} left for today.` : ''}`}</p>
          </div>
          <LogoScene className="hello__scene" compact />
        </section>
        <SetByTeacher />
        <div className="grid">
          <Focus items={data.focus} weakest={weakest} i={1} onTick={onTick} />
          <Stats data={data} i={2} />
          <Subjects subjects={data.subjects} i={6} />
          <Weekly days={data.weekly} i={7} />
          <Extremes data={data} i={8} />
          <figure className="card quote-card" style={{ ...order(10), ...(ranked ? {} : { gridColumn: '1 / -1' }) }}>
            <blockquote>Small steps every day lead to big results.</blockquote>
            <Icon name="m3-mark" className="quote-card__mark" />
          </figure>
        </div>
      </div>
    </div>
  );
}

export function Dashboard() {
  useTitle('Dashboard');
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadedAt = useRef(0);

  const load = useCallback(async (silent: boolean) => {
    if (!silent) setError(null);
    try {
      setData(await api<Data>('GET', `/dashboard/overview${tzQuery}`));
      loadedAt.current = Date.now();
    } catch (problem) {
      if (!silent) setError(messageOf(problem)); // a quiet refresh keeps the last good numbers
    }
  }, []);

  useEffect(() => {
    void load(false);
    const onShow = () => {
      if (!document.hidden && loadedAt.current > 0 && Date.now() - loadedAt.current > STALE_MS) void load(true);
    };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [load]);

  const tick = async (item: FocusItem) => {
    const mark = (done: boolean) => setData((now) => now && { ...now, focus: now.focus.map((f) => (f.id === item.id ? { ...f, done } : f)) });
    mark(!item.done);
    try {
      await api('POST', `/dashboard/focus/${encodeURIComponent(item.id)}${tzQuery}`, { done: !item.done });
    } catch {
      mark(item.done);
      toast("We couldn't save that. Try again.");
    }
  };

  return (
    <PageStyles sheets={[dashboardCss, assignmentsCss]}>
      <Main>
        {data ? <Loaded data={data} onTick={(item) => void tick(item)} /> : error ? (
          <section className="card state-card" aria-labelledby="error-title">
            <Icon name="i-alert" className="ico state-card__ico" />
            <h1 id="error-title" tabIndex={-1}>We couldn't load your dashboard</h1>
            <p>{error}</p>
            <button type="button" className="btn btn--primary" onClick={() => void load(false)}><Icon name="i-refresh" /><span>Try again</span></button>
          </section>
        ) : (
          <div className="loading" aria-live="polite" aria-busy="true">
            <div className="skeleton skeleton--title" />
            <div className="skeleton-grid"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>
            <span className="sr-only">Loading your dashboard</span>
          </div>
        )}
      </Main>
    </PageStyles>
  );
}
