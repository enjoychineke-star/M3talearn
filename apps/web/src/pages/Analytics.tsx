import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { tzQuery } from '../lib/api';
import { count, duration, parseDay, plural, signed } from '../lib/format';
import type { Analytics as Data, DayMinutes } from '../lib/types';
import { useGrown } from '../lib/useGrown';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import analyticsCss from '../styles/analytics.css?url';
import { LineChart, TableView } from '../ui/charts';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** Topics answered at least this well are not called weak. */
const WEAK_BELOW = 80;
const date = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat(undefined, options);
  return (iso: string) => f.format(parseDay(iso));
};
const fullDay = date({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDay = date({ day: 'numeric', month: 'short' });
const monthName = date({ month: 'short' });
const monthYear = date({ month: 'long', year: 'numeric' });
const total = (days: readonly DayMinutes[]): number => days.reduce((sum, d) => sum + d.minutes, 0);
const activeIn = (days: readonly DayMinutes[]): number => days.filter((d) => d.minutes > 0).length;
const percent = (value: number | null): string => (value === null ? '–' : `${value}%`);

function Card({ id, title, sub, aside, children }: { id: string; title: string; sub: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="acard" aria-labelledby={id}>
      <header className="acard__head"><div><h2 id={id}>{title}</h2><p className="acard__sub">{sub}</p></div>{aside}</header>
      {children}
    </section>
  );
}

function Delta({ value, children }: { value: number; children: ReactNode }) {
  const way = value > 0 ? 'up' : value < 0 ? 'down' : 'flat';
  return <span className={`delta delta--${way}`}><Icon name={`i-${way}`} /><span>{children}</span></span>;
}

function Meter({ value, kind = 'now' }: { value: number; kind?: 'now' | 'before' }) {
  const grown = useGrown();
  return <span className="meter" aria-hidden="true"><span className={`meter__fill meter__fill--${kind}`} style={{ width: grown ? `${value}%` : '0%' }} /></span>;
}

function Stat({ title, value, note, children }: { title: string; value: string; note: string; children?: ReactNode }) {
  return <article className="stat"><h2>{title}</h2><p className="stat__value">{value}</p><p className="stat__delta">{children}</p><p className="stat__note">{note}</p></article>;
}

/** Weeks since the first quiz, when confidence starts to mean something. */
const knownGrowth = (data: Data) => data.growth.flatMap((g) => (g.confidence === null ? [] : [{ weekStart: g.weekStart, confidence: g.confidence }]));

function Stats({ data }: { data: Data }) {
  const days = data.heatmap.days;
  const now = days.slice(-30);
  const before = days.slice(-60, -30);
  const studied = total(before);
  const change = studied > 0 ? Math.round(((total(now) - studied) / studied) * 100) : null;
  const moreDays = activeIn(now) - activeIn(before);
  const score = data.weeks.at(-1)?.avgScore ?? null;
  const monthAgo = data.weeks.at(-5)?.avgScore ?? null;
  const growth = knownGrowth(data);
  const first = growth[0];
  const last = growth.at(-1);
  return (
    <section className="stats" aria-label="Summary">
      <Stat title="Study time" value={duration(total(now))} note="last 30 days">{change !== null && <><Delta value={change}>{signed(change)}%</Delta> vs the 30 days before</>}</Stat>
      <Stat title="Active days" value={String(activeIn(now))} note="of the last 30 days">{studied > 0 && <><Delta value={moreDays}>{signed(moreDays)}</Delta> vs the 30 days before</>}</Stat>
      <Stat title="Average score" value={percent(score)} note="across the subjects you have tried">{score !== null && monthAgo !== null && <><Delta value={score - monthAgo}>{signed(score - monthAgo)} {plural(score - monthAgo, 'point')}</Delta> vs 4 weeks ago</>}</Stat>
      {first && last && first !== last
        ? <Stat title="Confidence growth" value={signed(last.confidence - first.confidence)} note={`since the week of ${shortDay(first.weekStart)}`}><Delta value={last.confidence - first.confidence}>now {last.confidence}%</Delta> from {first.confidence}%</Stat>
        : <Stat title="Confidence" value={percent(last?.confidence ?? null)} note="growth shows after your second week" />}
    </section>
  );
}

/* ------------------------------------------------------------------ the year */

const shade = (minutes: number): number => (minutes <= 0 ? 0 : minutes < 30 ? 1 : minutes < 90 ? 2 : minutes < 150 ? 3 : 4);
const studiedText = (d: DayMinutes): string => (d.minutes === 0 ? 'no study' : `${duration(d.minutes)} studied`);

/** Days in a row up to today. A day that is not over yet does not break the run. */
export function streaks(days: readonly DayMinutes[]): { current: number; longest: number } {
  let run = 0;
  let longest = 0;
  days.forEach((d, i) => {
    if (d.minutes > 0) run += 1;
    else if (i < days.length - 1) run = 0;
    longest = Math.max(longest, run);
  });
  return { current: run, longest };
}

/** One column a week, Monday at the top. The first day sent is always a Monday. */
const Grid = memo(function Grid({ days, cursor, onShow, onHide }: { days: DayMinutes[]; cursor: number; onShow: (index: number, cell: HTMLElement) => void; onHide: () => void }) {
  const columns = Math.ceil(days.length / 7);
  return WEEKDAYS.map((name, r) => (
    <div key={name} className="heat__row" role="row" aria-label={name}>
      {Array.from({ length: columns }, (_, c) => {
        const i = c * 7 + r;
        const d = days[i];
        if (!d) return <div key={i} className="cell cell--empty" role="presentation" />;
        return (
          <div
            key={i} className="cell" role="gridcell" data-index={i} data-level={shade(d.minutes)} tabIndex={i === cursor ? 0 : -1} aria-label={`${fullDay(d.date)}: ${studiedText(d)}`}
            onMouseEnter={(e) => onShow(i, e.currentTarget)} onMouseLeave={onHide} onFocus={(e) => onShow(i, e.currentTarget)} onBlur={onHide}
          />
        );
      })}
    </div>
  ));
});

function Year({ days }: { days: DayMinutes[] }) {
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const columns = Math.ceil(days.length / 7);
  const [cell, setCell] = useState(14);
  const [cursor, setCursor] = useState(days.length - 1);
  const [tip, setTip] = useState<{ day: DayMinutes; left: number; top: number } | null>(null);

  // On wide screens the year fills the card. On narrow ones the squares stay readable and the row scrolls, newest first.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const size = () => setCell(window.innerWidth <= 640 ? 12 : Math.min(20, Math.max(12, Math.floor((el.clientWidth - 46 - (columns - 1) * 3) / columns))));
    size();
    const watch = new ResizeObserver(size);
    watch.observe(el);
    return () => watch.disconnect();
  }, [columns]);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [cell]);

  const show = useCallback((index: number, target: HTMLElement) => {
    const day = days[index];
    const frame = box.current?.getBoundingClientRect();
    if (!day || !frame) return;
    const at = target.getBoundingClientRect();
    setTip({ day, left: Math.min(Math.max(at.left - frame.left + at.width / 2, 130), Math.max(130, frame.width - 130)), top: at.top - frame.top - 8 });
  }, [days]);
  const hide = useCallback(() => setTip(null), []);

  // The arrow keys carry on from whichever day was clicked or reached last.
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const index = event.target.dataset.index;
    if (index !== undefined) setCursor(Number(index));
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') return hide();
    const row = cursor % 7;
    const lastInRow = row + 7 * Math.floor((days.length - 1 - row) / 7);
    const to = { ArrowUp: row > 0 ? cursor - 1 : cursor, ArrowDown: row < 6 ? cursor + 1 : cursor, ArrowLeft: cursor - 7, ArrowRight: cursor + 7, Home: row, End: lastInRow }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    if (!days[to]) return;
    box.current?.querySelector<HTMLElement>(`[data-index="${to}"]`)?.focus();
  };

  const months = useMemo(() => {
    const labels: { column: number; text: string }[] = [];
    for (let c = 0; c < columns - 1; c += 1) {
      const monday = days[c * 7];
      if (monday && parseDay(monday.date).getDate() <= 7 && c - (labels.at(-1)?.column ?? -10) >= 3) labels.push({ column: c, text: monthName(monday.date) });
    }
    return labels;
  }, [days, columns]);
  const { current, longest } = streaks(days);
  return (
    <Card
      id="heat-title" title="Study activity" sub={`${duration(total(days))} across ${count(activeIn(days), 'day')} this past year. Current streak ${count(current, 'day')}, longest ${longest}.`}
      aside={<div className="legend legend--scale" aria-hidden="true"><span>Less</span>{[0, 1, 2, 3, 4].map((n) => <i key={n} className="swatch" data-level={n} />)}<span>More</span></div>}
    >
      <div className="heat" ref={box} style={{ '--cell': `${cell}px` } as CSSProperties}>
        <div className="heat__scroll" ref={scroller} onScroll={hide}>
          <div className="heat__months" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${columns}, var(--cell))` }}>{months.map((m) => <span key={m.column} style={{ gridColumn: m.column + 1 }}>{m.text}</span>)}</div>
          <div className="heat__body">
            <div className="heat__days" aria-hidden="true"><span>Mon</span><span /><span>Wed</span><span /><span>Fri</span><span /><span /></div>
            <div className="heat__grid" role="grid" tabIndex={-1} aria-label="Minutes studied each day for the last year. Use the arrow keys to move between days." onFocus={onFocus} onKeyDown={onKey}><Grid days={days} cursor={cursor} onShow={show} onHide={hide} /></div>
          </div>
        </div>
        {tip && <div className="tip" style={{ left: tip.left, top: tip.top }}><strong>{fullDay(tip.day.date)}</strong> {studiedText(tip.day)}</div>}
      </div>
      <p className="heat__key">Quiz time and study sessions you marked done. Shaded by minutes a day: none, under 30, under 90, under 150, and 150 or more.</p>
    </Card>
  );
}

/* ------------------------------------------------------------------ scores and time */

interface Column { key: string; label: string; name: string; score: number | null; minutes: number; current: boolean }
function Scores({ id, title, sub, columns }: { id: string; title: string; sub: string; columns: Column[] }) {
  const grown = useGrown();
  const full = (c: Column) => `${c.name}${c.current ? ' (so far)' : ''}`;
  return (
    <Card id={id} title={title} sub={sub}>
      <ol className="bars">
        {columns.map((c) => (
          <li key={c.key} className={`bar${c.current ? ' bar--current' : ''}`}>
            <span className="sr-only">{full(c)}: {c.score === null ? 'no score yet' : `${c.score}% average`}, {duration(c.minutes)} studied</span>
            <span className="bar__value" aria-hidden="true">{percent(c.score)}</span>
            <span className="bar__track" aria-hidden="true"><span className="bar__fill" style={{ height: grown && c.score !== null ? `${Math.max(2, c.score)}%` : '0%' }} /></span>
            <span className="bar__label" aria-hidden="true">{c.label}</span>
            <span className="bar__sub" aria-hidden="true">{duration(c.minutes)}</span>
          </li>
        ))}
      </ol>
      <TableView caption={title} head={['Period', 'Average score', 'Study time']} rows={columns.map((c) => [full(c), percent(c.score), duration(c.minutes)])} />
    </Card>
  );
}

function Subjects({ subjects }: { subjects: Data['subjects'] }) {
  const tried = subjects.filter((s) => s.tried).sort((a, b) => b.score - a.score);
  const rest = subjects.filter((s) => !s.tried);
  return (
    <Card
      id="subjects-title" title="Subject comparison" sub="Average score now and a month ago"
      aside={<div className="legend" aria-hidden="true"><span className="key key--now" />Now<span className="key key--before" />A month ago</div>}
    >
      <ul className="subjects">
        {tried.map((s) => (
          <li key={s.name} className="subject">
            <span className="subject__name">{s.name}</span>
            <span className="subject__bars"><Meter value={s.score} />{s.previous !== null && <Meter value={s.previous} kind="before" />}</span>
            <span className="subject__nums"><strong>{s.score}%</strong><small>{s.previous === null ? 'new' : `was ${s.previous}%`}</small></span>
            <span className="subject__delta">{s.previous !== null && <Delta value={s.score - s.previous}>{signed(s.score - s.previous)}</Delta>}</span>
          </li>
        ))}
      </ul>
      {rest.length > 0 && <p className="empty">Not tried yet: {rest.map((s) => s.name).join(', ')}. <Link to="/quiz">Take a quiz</Link></p>}
      {tried.length > 0 && <TableView caption="Subject comparison" head={['Subject', 'Now', 'A month ago', 'Change']} rows={tried.map((s) => [s.name, `${s.score}%`, percent(s.previous), s.previous === null ? '–' : signed(s.score - s.previous)])} />}
    </Card>
  );
}

function Time({ data }: { data: Data }) {
  const grown = useGrown();
  const days = data.heatmap.days;
  const month = total(days.slice(-30));
  const quizTime = data.subjects.reduce((sum, s) => sum + s.minutes, 0);
  const share = (minutes: number) => (quizTime > 0 ? Math.round((minutes / quizTime) * 100) : 0);
  const rows = data.subjects.filter((s) => s.minutes > 0).sort((a, b) => b.minutes - a.minutes);
  // Which weekdays the student studies most, from the last twelve weeks.
  const recent = days.slice(-84);
  const averages = WEEKDAYS.map((_, i) => total(recent.filter((d) => (parseDay(d.date).getDay() + 6) % 7 === i)) / 12);
  const best = Math.max(...averages);
  const top = best > 0 ? averages.indexOf(best) : -1;
  return (
    <Card id="time-title" title="Time spent" sub={`${duration(month)} in the last 30 days, about ${duration(month / 30)} a day`}>
      <h3 className="weekday__title">Quiz time by subject, last 30 days</h3>
      {rows.length === 0 ? <p className="empty">No quizzes in the last 30 days.</p> : (
        <ul className="timelist">
          {rows.map((s) => (
            <li key={s.name} className="timerow"><span className="timerow__name">{s.name}</span><Meter value={share(s.minutes)} /><span className="timerow__value">{duration(s.minutes)} · {share(s.minutes)}%</span></li>
          ))}
        </ul>
      )}
      <div className="weekday">
        <h3 className="weekday__title">{top >= 0 ? `You study most on ${WEEKDAYS[top]}s` : 'Your week'}</h3>
        <ol className="weekday__cols">
          {averages.map((avg, i) => (
            <li key={WEEKDAYS[i]} className={`wd${i === top ? ' wd--top' : ''}`}>
              <span className="sr-only">{WEEKDAYS[i]}s: about {duration(avg)} on average</span>
              <span className="wd__track" aria-hidden="true"><span className="wd__fill" style={{ height: grown && avg > 0 ? `${Math.max(3, (avg / best) * 100)}%` : '0%' }} /></span>
              <span className="wd__name" aria-hidden="true">{WEEKDAYS[i]?.slice(0, 3)}</span>
              <span className="wd__value" aria-hidden="true">{duration(avg)}</span>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ what to work on */

const TREND = { up: 'Improving', down: 'Slipping', flat: 'Steady' } as const;
function Weak({ concepts }: { concepts: Data['weakConcepts'] }) {
  const weak = concepts.filter((c) => c.accuracy < WEAK_BELOW).slice(0, 5);
  return (
    <Card id="weak-title" title="Topics to work on" sub="Where you get the most questions wrong, weakest first">
      {weak.length === 0 ? <p className="empty">{concepts.length === 0 ? 'Take a quiz and this list fills itself in.' : `Nothing stands out: you get at least ${WEAK_BELOW}% right in every topic you have tried.`}</p> : (
        <ol className="weak">
          {weak.map((c, i) => (
            <li key={`${c.subject} ${c.concept}`} className="concept">
              <span className="concept__rank" aria-hidden="true">{i + 1}</span>
              <div className="concept__main">
                <div className="concept__title"><strong>{c.concept}</strong><span className="tag">{c.subject}</span>{c.accuracy < 60 && <span className="tag tag--focus">Needs work</span>}</div>
                <Meter value={c.accuracy} />
              </div>
              <div className="concept__stats"><strong>{c.accuracy}%</strong><small>of {count(c.attempts, 'question')}</small></div>
              <span className={`delta delta--${c.trend} concept__trend`}><Icon name={`i-${c.trend}`} /><span>{TREND[c.trend]}</span></span>
              <div className="concept__actions">
                <Link className="btn btn--secondary btn--sm" to={`/tutor?topic=${encodeURIComponent(c.concept)}`} aria-label={`Ask the AI Tutor to explain ${c.concept}`}><span className="btn__label">Explain</span></Link>
                {c.quizTopic && <Link className="btn btn--ghost btn--sm" to={`/quiz?topic=${encodeURIComponent(c.quizTopic)}`} aria-label={`Take a quiz on ${c.quizTopic}`}><span className="btn__label">Quiz</span></Link>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function Growth({ data }: { data: Data }) {
  const weeks = knownGrowth(data);
  const first = weeks[0];
  const last = weeks.at(-1);
  const high = weeks.reduce((best, w) => (w.confidence > best.confidence ? w : best), first ?? { weekStart: '', confidence: 0 });
  return (
    <Card id="growth-title" title="Growth" sub="Your confidence at the end of each week">
      {weeks.length < 2 || !first || !last ? <p className="empty">This chart starts in your second week of quizzes.</p> : (
        <>
          <LineChart points={weeks.map((w) => ({ label: shortDay(w.weekStart), value: w.confidence }))} summary={`Confidence went from ${first.confidence}% to ${last.confidence}% over ${weeks.length} weeks.`} />
          <dl className="facts">
            <div className="fact"><dt>Week of {shortDay(first.weekStart)}</dt><dd>{first.confidence}%</dd></div>
            <div className="fact"><dt>Best week</dt><dd>{high.confidence}% · {shortDay(high.weekStart)}</dd></div>
            <div className="fact"><dt>This week</dt><dd>{last.confidence}%</dd></div>
          </dl>
          <TableView caption="Confidence by week" head={['Week of', 'Confidence']} rows={weeks.map((w) => [shortDay(w.weekStart), `${w.confidence}%`])} />
        </>
      )}
    </Card>
  );
}

function Exam({ p }: { p: Data['practice'] }) {
  const left = Math.max(0, p.quizzesNeeded - p.quizzes);
  const covered = p.topicsTotal > 0 ? Math.round((p.topicsPractised / p.topicsTotal) * 100) : 0;
  const untouched = p.topicsTotal - p.topicsPractised;
  return (
    <Card id="exam-title" title={p.exam ? `${p.exam} practice` : 'Practice'} sub={p.exam ? `How your ${p.exam} preparation is going` : 'How much of your class you have covered'}>
      <div className="pred__numbers">
        <p><span className="pred__label">Practice average</span><strong>{percent(p.average)}</strong><span className="pred__range">{p.average === null ? `${count(left, 'more quiz', 'more quizzes')} to see it` : 'your latest quizzes'}</span></p>
        <p><span className="pred__label">Topics practised</span><strong>{p.topicsPractised}<small>/{p.topicsTotal}</small></strong><span className="pred__range">{covered}% of the topics here for your class</span></p>
      </div>
      <Meter value={covered} />
      <h3 className="pred__why">What to do next</h3>
      <ul className="basis">
        {left > 0 && <li><Icon name="i-target" /><span>Take {count(left, 'more quiz', 'more quizzes')}. One or two results are not enough to judge by.</span></li>}
        {untouched > 0 && <li><Icon name="i-book" /><span>{count(untouched, 'topic is', 'topics are')} still untouched. <Link to="/quiz">Pick one for your next quiz</Link>.</span></li>}
        <li><Icon name="i-calendar" /><span><Link to="/plan">Make a study plan</Link> so your weakest topics get the most time.</span></li>
      </ul>
      <p className="pred__fine">This is how you did on M3taLearn quizzes. It is not a prediction of your exam grade.</p>
    </Card>
  );
}

export function Analytics() {
  useTitle('Analytics');
  const { data, error, reload } = useLoad<Data>(`/analytics${tzQuery}`);
  const fresh = data && total(data.heatmap.days) === 0 && !data.subjects.some((s) => s.tried);
  return (
    <PageStyles sheets={[analyticsCss]}>
      <Main className="analytics" labelledBy="analytics-title">
        <div className="analytics__head">
          <div className="analytics__title"><h1 id="analytics-title" tabIndex={-1}>Analytics</h1><span className="powered"><Icon name="i-spark" />Built from your quizzes</span></div>
          <p className="analytics__sub">How you study, how you are scoring, and what to work on next. It updates every time you finish a quiz.</p>
        </div>
        {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
        {!data && !error && <div className="loading" aria-busy="true"><span className="sr-only" role="status">Loading your analytics</span><div className="skeleton skeleton--bar" /><div className="skeleton" /><div className="skeleton" /></div>}
        {fresh && (
          <section className="acard" aria-labelledby="fresh-title">
            <h2 id="fresh-title">Nothing to show yet</h2>
            <p className="empty">Your scores, study time and topics to work on appear here after your first quiz. It takes about five minutes.</p>
            <Link className="btn btn--primary" to="/quiz"><span className="btn__label">Take your first quiz</span></Link>
          </section>
        )}
        {data && !fresh && (
          <div className="content">
            <Stats data={data} />
            <Year days={data.heatmap.days} />
            <div className="grid2">
              <Scores id="weekly-title" title="Weekly performance" sub="Your average score at the end of each week" columns={data.weeks.map((w) => ({ key: w.weekStart, label: w.current ? 'Now' : shortDay(w.weekStart), name: `Week of ${shortDay(w.weekStart)}`, score: w.avgScore, minutes: w.minutes, current: w.current }))} />
              <Scores id="monthly-title" title="Monthly performance" sub="Your average score at the end of each month" columns={data.months.map((m) => ({ key: m.month, label: monthName(`${m.month}-01`), name: monthYear(`${m.month}-01`), score: m.avgScore, minutes: m.minutes, current: m.current }))} />
            </div>
            <div className="grid2"><Subjects subjects={data.subjects} /><Time data={data} /></div>
            <Weak concepts={data.weakConcepts} />
            <div className="grid2"><Growth data={data} /><Exam p={data.practice} /></div>
          </div>
        )}
      </Main>
    </PageStyles>
  );
}
