import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

/** The same numbers as a table, for anyone who would rather read than look. */
export function TableView({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  return (
    <details className="table-view">
      <summary>Show as a table</summary>
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{rows.map(([first, ...rest]) => <tr key={first}><th scope="row">{first}</th>{rest.map((cell, i) => <td key={head[i + 1]}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </details>
  );
}

export interface Point { label: string; value: number }
const PAD = { l: 44, r: 54, t: 14, b: 30 };
const TICKS = [0, 25, 50, 75, 100];

/** A line of percentages over time. Hover, touch or the arrow keys read out each point. */
export function LineChart({ points, summary }: { points: Point[]; summary: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  const last = points.length - 1;
  const cursor = useRef(last);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => setRoom(el.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const width = Math.max(260, room);
  const height = width < 420 ? 210 : 240;
  const innerW = width - PAD.l - PAD.r;
  const x = (i: number) => PAD.l + (innerW * i) / Math.max(1, last);
  const y = (v: number) => PAD.t + (height - PAD.t - PAD.b) * (1 - v / 100);
  const show = (i: number) => {
    cursor.current = Math.min(last, Math.max(0, i));
    setAt(cursor.current);
  };
  const onKey = (event: KeyboardEvent) => {
    const to = { ArrowLeft: cursor.current - 1, ArrowRight: cursor.current + 1, Home: 0, End: last }[event.key];
    if (event.key === 'Escape') setAt(null);
    if (to === undefined) return;
    event.preventDefault();
    show(to);
  };
  const end = points[last];
  const active = at === null ? undefined : points[at];
  if (!end) return null;
  return (
    <div
      ref={host} className="chart" tabIndex={0} role="group" aria-label={`${summary} Use the left and right arrow keys to read each point, or open the table below.`}
      onFocus={() => show(cursor.current)} onBlur={() => setAt(null)} onKeyDown={onKey}
    >
      <svg
        className="chart__svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false"
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          show(Math.round(((((e.clientX - box.left) / box.width) * width - PAD.l) / innerW) * last));
        }}
        onPointerLeave={() => setAt(null)}
      >
        {TICKS.map((t) => (
          <g key={t}>
            <line className="chart__grid" x1={PAD.l} x2={width - PAD.r} y1={y(t)} y2={y(t)} />
            <text className="chart__tick" x={PAD.l - 8} y={y(t) + 4} textAnchor="end">{t}%</text>
          </g>
        ))}
        {[...new Set([0, ...(last > 3 ? [Math.floor(last / 2)] : []), last])].map((i) => (
          <text key={i} className="chart__tick" x={x(i)} y={height - 8} textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'}>{points[i]?.label}</text>
        ))}
        <path className="chart__line" d={points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${y(p.value)}`).join(' ')} />
        <circle className="chart__dot" cx={x(last)} cy={y(end.value)} r={5} />
        <text className="chart__end" x={x(last) + 10} y={y(end.value) + 4}>{end.value}%</text>
        {at !== null && active && (
          <>
            <line className="chart__cross" x1={x(at)} x2={x(at)} y1={PAD.t} y2={height - PAD.b} />
            <circle className="chart__dot chart__dot--hover" cx={x(at)} cy={y(active.value)} r={5} />
          </>
        )}
      </svg>
      <div role="status">
        {at !== null && active && <div className="tip tip--chart" style={{ left: Math.min(Math.max(x(at), 70), Math.max(70, width - 70)), top: y(active.value) - 12 }}><strong>{active.label}</strong> {active.value}%</div>}
      </div>
    </div>
  );
}
