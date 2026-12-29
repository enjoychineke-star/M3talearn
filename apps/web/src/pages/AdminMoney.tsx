import { useState } from 'react';
import { api, messageOf } from '../lib/api';
import { count, when } from '../lib/format';
import type { AdminPayments } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { money, shortDate } from '../ui/AdminList';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-names';
import { Notice } from '../ui/Notice';
import { useToast } from '../ui/Toasts';

const STATE: Readonly<Record<string, [label: string, look: string, icon: IconName]>> = {
  paid: ['Paid', 'active', 'i-check'], pending: ['Waiting', 'trial', 'i-clock'], expired: ['Not paid', 'suspended', 'i-close'], refunded: ['Refunded', 'suspended', 'i-refresh'], review: ['Check this', 'past_due', 'i-alert'],
};

/** Every payment made on the website. Refunds are made in Paystack, then checked here. */
export function Payments({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const [query, setQuery] = useState({ status: '', page: 1 });
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useLoad<AdminPayments>(`/admin/payments?status=${query.status}&page=${query.page}`);
  const check = async (id: string) => {
    setBusy(true);
    try {
      const { status } = await api<{ status: string }>('POST', `/admin/payments/${id}/check`, {}, 30_000);
      toast(`Paystack says: ${(STATE[status]?.[0] ?? status).toLowerCase()}.`);
      onChange();
      await reload();
    } catch (e) {
      toast(messageOf(e));
    }
    setBusy(false);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <section className="acard" aria-labelledby="payments-title">
      <header className="acard__head"><div><h2 id="payments-title">Payments</h2><p className="acard__sub">Money paid through Paystack. To refund someone, do it in your Paystack dashboard, then press Check here: their plan ends.</p></div></header>
      {data && !data.enabled && <p className="empty">Payments are not switched on, so everything is free for everyone. To start selling plans, put your Paystack secret key in the server’s settings as PAYSTACK_SECRET_KEY and restart it.</p>}
      {data?.enabled && data.testMode && <p className="empty">Test mode: no real money moves.</p>}
      <div className="toolbar">
        <div className="field"><label htmlFor="pay-status">Status</label><select id="pay-status" value={query.status} onChange={(e) => setQuery({ status: e.target.value, page: 1 })}><option value="">All payments</option>{Object.entries(STATE).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}</select></div>
        <p className="count" role="status">{data && count(data.total, 'payment')}</p>
      </div>
      {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
      {!data && !error && <div className="skeleton" aria-hidden="true" />}
      {data?.items.length === 0 && <p className="empty">{query.status ? 'No payments match that.' : 'No payments yet.'}</p>}
      {data && data.items.length > 0 && (
        <div className="table-wrap" role="region" aria-label="Table of payments" tabIndex={0}>
          <table className="grid">
            <caption className="sr-only">Payments</caption>
            <thead><tr><th scope="col">Who paid</th><th scope="col">For</th><th scope="col" className="num">Amount</th><th scope="col">Status</th><th scope="col">Started</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {data.items.map((p) => {
                const [label, look, icon] = STATE[p.status] ?? [p.status, 'plain', 'i-check'];
                return (
                  <tr key={p.id}>
                    <th scope="row">{p.payer}<span className="sub">{p.reference}</span></th>
                    <td>{p.forSchool ? <>{p.school}<span className="sub">{count(p.seats, p.kind === 'add' ? 'added place' : 'student')}</span></> : 'Student plan'}</td>
                    <td className="num">{money(p.amountKobo, 'NGN', true)}{p.testMode && <span className="sub">test</span>}</td>
                    <td><span className={`chip chip--${look}`}><Icon name={icon} />{label}</span>{p.endsAt && p.status === 'paid' && <span className="sub">until {shortDate(p.endsAt)}</span>}</td>
                    <td className="nowrap">{when(p.createdAt)}</td>
                    <td className="act">{data.enabled && p.status !== 'refunded' && <button type="button" className="btn btn--ghost btn--sm" aria-label={`Check with Paystack: ${p.payer}, ${p.reference}`} disabled={busy} onClick={() => void check(p.id)}>Check</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && pages > 1 && (
        <nav className="pager" aria-label="Pages of payments">
          <button type="button" className="btn btn--secondary btn--sm" disabled={data.page <= 1} onClick={() => setQuery({ ...query, page: data.page - 1 })}>Previous</button>
          <p className="pager__text">Page {data.page} of {pages}</p>
          <button type="button" className="btn btn--secondary btn--sm" disabled={data.page >= pages} onClick={() => setQuery({ ...query, page: data.page + 1 })}>Next</button>
        </nav>
      )}
    </section>
  );
}
