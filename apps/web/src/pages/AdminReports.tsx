import { useState, type FormEvent } from 'react';
import { api, messageOf } from '../lib/api';
import { toCsv } from '../lib/csv';
import { count, isoDay, when } from '../lib/format';
import type { AdminReport, AdminRevenue } from '../lib/types';
import { useGrown } from '../lib/useGrown';
import { useLoad } from '../lib/useLoad';
import { AdminField, money } from '../ui/AdminList';
import { TableView } from '../ui/charts';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { useToast } from '../ui/Toasts';

export function Revenue() {
  const { data, error, reload } = useLoad<AdminRevenue>('/admin/revenue');
  const grown = useGrown();
  if (error) return <Notice onRetry={() => void reload()}>{error.message}</Notice>;
  if (!data) return <div className="skeleton" aria-hidden="true" />;
  const cash = (cents: number) => money(cents, data.currency);
  const peak = Math.max(1, ...data.months.map((m) => m.amountCents));
  const stats: [string, string, string][] = [
    ['This month', cash(data.mrrCents), 'per month, from active plans'],
    ['A year of this', cash(data.arrCents), 'at today’s rate'],
    ['Per subscriber', cash(data.arpuCents), 'average each month'],
    ['Growth', `${data.growthPct > 0 ? '+' : ''}${data.growthPct}%`, 'since last month'],
    ['Lost', `${data.churnPct}%`, 'of subscriptions, last 30 days'],
    ['Past due', cash(data.atRiskCents), count(data.pastDueCount, 'subscription')],
  ];
  return (
    <>
      <div className="stats">
        {stats.map(([title, value, note]) => <article key={title} className={`stat${title === 'Past due' && data.pastDueCount > 0 ? ' stat--warn' : ''}`}><h3>{title}</h3><p className="stat__value">{value}</p><p className="stat__note">{note}</p></article>)}
      </div>
      <div className="split">
        <section className="acard" aria-labelledby="months-title">
          <header className="acard__head"><div><h2 id="months-title">Revenue by month</h2><p className="acard__sub">Last 12 months. Only active, paid plans count.</p></div></header>
          <ol className="bars" aria-label="Revenue by month">
            {data.months.map((m) => (
              <li key={m.month} className={m.amountCents === 0 ? 'bar bar--none' : 'bar'} tabIndex={0} data-tip={cash(m.amountCents)} style={{ '--h': `${grown ? (m.amountCents / peak) * 78 : 0}%` } as object}>
                <span className="sr-only">{m.label}: {cash(m.amountCents)}</span>
                <span className="bar__fill" aria-hidden="true" /><span className="bar__label" aria-hidden="true">{m.label.split(' ')[0]}</span>
              </li>
            ))}
          </ol>
          <TableView caption="Revenue by month" head={['Month', 'Revenue']} rows={data.months.map((m) => [m.label, cash(m.amountCents)])} />
        </section>
        <section className="acard" aria-labelledby="plans-title">
          <header className="acard__head"><div><h2 id="plans-title">By plan</h2><p className="acard__sub">Where this month’s revenue comes from</p></div></header>
          <ul className="plans">
            {data.byPlan.map((p) => {
              const share = data.mrrCents === 0 ? 0 : Math.round((p.amountCents / data.mrrCents) * 100);
              return (
                <li key={p.plan} className="plan">
                  <div className="plan__row"><span className="plan__name">{p.label}</span><span className="plan__amount">{cash(p.amountCents)}</span></div>
                  <span className="meter"><span className="meter__fill" style={{ width: `${grown ? share : 0}%` }} /></span>
                  <span className="plan__sub">{count(p.subscribers, 'subscription')} · {share}% of revenue</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </>
  );
}

const TYPES = { schools: 'Schools', teachers: 'Teachers', students: 'Students', subscriptions: 'Subscriptions', revenue: 'Revenue' } as const;
const RANGES = { '30d': 'The last 30 days', '90d': 'The last 90 days', '12m': 'The last 12 months', all: 'All time' } as const;
const PREVIEW = 8;

export function Reports({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const [type, setType] = useState<keyof typeof TYPES>('schools');
  const [range, setRange] = useState<keyof typeof RANGES>('all');
  const [report, setReport] = useState<AdminReport | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const build = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setReport(null);
    setProblem('');
    try {
      setReport(await api<AdminReport>('GET', `/admin/reports/${type}?range=${range}`));
      onChange();
    } catch (e) {
      setProblem(messageOf(e));
    }
    setBusy(false);
  };
  const download = (r: AdminReport) => {
    const url = URL.createObjectURL(new Blob([toCsv(r.columns, r.rows)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `m3talearn-${type}-${range}-${isoDay(new Date())}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Report downloaded.');
  };
  return (
    <>
      <form className="acard report" aria-labelledby="report-title" onSubmit={(e) => void build(e)}>
        <header className="acard__head"><div><h2 id="report-title">Build a report</h2><p className="acard__sub">Choose what to include, look it over, then download it as a file that opens in Excel or Google Sheets.</p></div></header>
        <div className="report__grid">
          <AdminField label="Report">{(p) => <select {...p} value={type} disabled={busy} onChange={(e) => { setType(e.target.value as typeof type); setReport(null); }}>{Object.entries(TYPES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</AdminField>
          <AdminField label="Joined or started in">{(p) => <select {...p} value={range} disabled={busy} onChange={(e) => { setRange(e.target.value as typeof range); setReport(null); }}>{Object.entries(RANGES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</AdminField>
          <button type="submit" className="btn btn--primary report__go" disabled={busy}><span className="btn__label">{busy ? 'Building…' : 'Build report'}</span></button>
        </div>
        <p className="privacy"><Icon name="i-lock" /><span>Reports contain personal information. Building one is recorded in the activity log. Keep downloaded files private.</span></p>
      </form>
      {problem && <Notice>{problem}</Notice>}
      {report && (
        <section className="acard" aria-labelledby="report-result">
          <header className="acard__head">
            <div><h2 id="report-result">{report.title}</h2><p className="acard__sub" role="status">{count(report.rows.length, 'row')} · {RANGES[range].toLowerCase()} · built {when(report.generatedAt)}</p></div>
            <button type="button" className="btn btn--secondary btn--sm" disabled={report.rows.length === 0} onClick={() => download(report)}><Icon name="i-download" /><span className="btn__label">Download CSV</span></button>
          </header>
          {report.rows.length > 0 && (
            <div className="table-wrap" role="region" aria-label="Report preview" tabIndex={0}>
              <table className="grid">
                <caption className="sr-only">{report.title} report preview</caption>
                <thead><tr>{report.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                <tbody>{report.rows.slice(0, PREVIEW).map((r, i) => <tr key={i}>{r.map((v, at) => (at === 0 ? <th key={at} scope="row">{v}</th> : <td key={at}>{v}</td>))}</tr>)}</tbody>
              </table>
            </div>
          )}
          <p className="report__more">{report.rows.length === 0 ? 'Nothing in that period. Try a longer one.' : report.rows.length > PREVIEW ? `These are the first ${PREVIEW} of ${report.rows.length.toLocaleString()} rows. The download has all of them.` : 'This is every row.'}</p>
        </section>
      )}
    </>
  );
}
