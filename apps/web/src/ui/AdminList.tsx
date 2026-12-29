import { useEffect, useId, useState, type ReactNode } from 'react';
import { count } from '../lib/format';
import type { Page } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { Icon } from './Icon';
import type { IconName } from './icon-names';
import { Notice } from './Notice';

const CHIP: Readonly<Record<string, [label: string, icon: IconName]>> = {
  active: ['Active', 'i-check'], trial: ['Trial', 'i-clock'], trialing: ['Trial', 'i-clock'],
  suspended: ['Suspended', 'i-pause'], past_due: ['Past due', 'i-alert'], canceled: ['Ended', 'i-close'],
  live: ['Live', 'i-check'], withdrawn: ['Withdrawn', 'i-pause'],
};
const LOOK: Readonly<Record<string, string>> = { trialing: 'trial', live: 'active', withdrawn: 'suspended' };
export function StateChip({ state }: { state: string }) {
  const [label, icon] = CHIP[state] ?? [state, 'i-check'];
  return <span className={`chip chip--${LOOK[state] ?? state}`}><Icon name={icon} />{label}</span>;
}

/** A label, whatever goes in the box, and what is wrong with it. */
export function AdminField({ label, error, hint, wide = false, children }: { label: string; error?: string | undefined; hint?: string; wide?: boolean; children: (props: { id: string; 'aria-describedby': string; 'aria-invalid': true | undefined }) => ReactNode }) {
  const id = useId();
  return (
    <div className={`field${wide ? ' field--wide' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': `${id}-note`, 'aria-invalid': error ? true : undefined })}
      <div className="field__note" id={`${id}-note`}>{hint && <p className="field__hint">{hint}</p>}<p className="field__error" role="alert">{error}</p></div>
    </div>
  );
}

export interface Column<T> { label: string; sort?: string; className?: string; cell: (row: T) => ReactNode }
type Option = readonly [value: string, label: string];

/** A list the server searches, filters, sorts and pages. The first column names the row. `version` going up reads it again. */
export function AdminList<T extends { id: string; status: string }>({ path, noun, searchFor, statuses, filterLabel, filters, columns, actions, empty, version = 0 }: {
  path: string; noun: string; searchFor: string; statuses: readonly Option[]; filterLabel: string; filters: readonly Option[]; columns: readonly Column<T>[];
  actions?: (row: T) => ReactNode; empty: string; version?: number;
}) {
  const id = useId();
  const [text, setText] = useState('');
  const [query, setQuery] = useState({ q: '', status: '', filter: '', sort: columns[0]?.sort ?? '', dir: 'asc' as 'asc' | 'desc', page: 1 });
  const { data, error, reload } = useLoad<Page<T>>(`${path}?${new URLSearchParams({ ...query, page: String(query.page) })}`);
  // The rows on screen stay (dimmed) until the next ones arrive.
  const [shown, setShown] = useState<Page<T>>();
  useEffect(() => { if (data) setShown(data); }, [data]);
  useEffect(() => { if (version > 0) void reload(); }, [version]);
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery((q) => (q.q === text.trim() ? q : { ...q, q: text.trim(), page: 1 })), 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  const narrowed = query.q !== '' || query.status !== '' || query.filter !== '';
  const pages = shown ? Math.max(1, Math.ceil(shown.total / shown.pageSize)) : 1;
  const first = shown ? (shown.page - 1) * shown.pageSize + 1 : 0;
  const pick = (key: 'status' | 'filter', label: string, all: string, options: readonly Option[]) => (
    <div className="field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <select id={`${id}-${key}`} value={query[key]} onChange={(e) => setQuery({ ...query, [key]: e.target.value, page: 1 })}>
        <option value="">{all}</option>
        {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select>
    </div>
  );
  return (
    <section className="acard" aria-label={`List of ${noun}`}>
      <div className="toolbar">
        <div className="field field--search">
          <label htmlFor={`${id}-q`} className="sr-only">{searchFor}</label>
          <Icon name="i-search" />
          <input id={`${id}-q`} type="search" maxLength={80} autoComplete="off" placeholder={searchFor} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        {pick('status', 'Status', 'All statuses', statuses)}
        {pick('filter', filterLabel, 'All', filters)}
        <p className="count" role="status">{shown && (pages === 1 ? count(shown.total, noun.slice(0, -1)) : `${first.toLocaleString()}–${(first + shown.items.length - 1).toLocaleString()} of ${shown.total.toLocaleString()} ${noun}`)}</p>
      </div>
      {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
      {!shown && !error && <div className="skeleton" aria-hidden="true" />}
      {shown && shown.items.length === 0 && (
        <div className="empty">
          <p>{narrowed ? `No ${noun} match that.` : empty}</p>
          {narrowed && <button type="button" className="btn btn--secondary btn--sm" onClick={() => { setText(''); setQuery({ ...query, q: '', status: '', filter: '', page: 1 }); }}>Clear search and filters</button>}
        </div>
      )}
      {shown && shown.items.length > 0 && (
        <div className="table-wrap" role="region" aria-label={`Table of ${noun}`} tabIndex={0} aria-busy={!data && !error}>
          <table className="grid">
            <caption className="sr-only">{noun}</caption>
            <thead>
              <tr>
                {columns.map((c) => {
                  const on = c.sort !== undefined && c.sort === query.sort;
                  return (
                    <th key={c.label} scope="col" className={c.className} aria-sort={c.sort ? (on ? (query.dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}>
                      {c.sort ? <button type="button" className="sortbtn" onClick={() => setQuery({ ...query, sort: c.sort ?? '', dir: on && query.dir === 'asc' ? 'desc' : 'asc', page: 1 })}>{c.label}{on && <Icon name={query.dir === 'asc' ? 'i-up' : 'i-down'} />}</button> : c.label}
                    </th>
                  );
                })}
                {actions && <th scope="col"><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {shown.items.map((row) => (
                <tr key={row.id} className={row.status === 'suspended' ? 'is-suspended' : undefined}>
                  {columns.map((c, i) => (i === 0 ? <th key={c.label} scope="row" className={c.className}>{c.cell(row)}</th> : <td key={c.label} className={c.className}>{c.cell(row)}</td>))}
                  {actions && <td className="act">{actions(row)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown && pages > 1 && (
        <nav className="pager" aria-label={`Pages of ${noun}`}>
          <button type="button" className="btn btn--secondary btn--sm" disabled={shown.page <= 1} onClick={() => setQuery({ ...query, page: shown.page - 1 })}>Previous</button>
          <p className="pager__text">Page {shown.page} of {pages}</p>
          <button type="button" className="btn btn--secondary btn--sm" disabled={shown.page >= pages} onClick={() => setQuery({ ...query, page: shown.page + 1 })}>Next</button>
        </nav>
      )}
    </section>
  );
}

export const money = (cents: number, currency: string, exact = false): string =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 0, maximumFractionDigits: exact ? 2 : 0 }).format(cents / 100);
export const shortDate = (iso: string): string => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso));
export const ago = (days: number): string => (days === 0 ? 'Today' : days === 1 ? 'Yesterday' : count(days, 'day ago', 'days ago'));
