import { useRef, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router';
import { when } from '../lib/format';
import type { AdminOverview } from '../lib/types';
import { useLoad, useOnReturn } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import adminCss from '../styles/admin.css?url';
import { money } from '../ui/AdminList';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { Review } from './AdminCommunity';
import { TutorReports } from './AdminTutorReports';
import { Payments } from './AdminMoney';
import { News } from './AdminNews';
import { People, Schools, Subscriptions } from './AdminPeople';
import { Reports, Revenue } from './AdminReports';

const TABS = [['schools', 'Schools'], ['teachers', 'Teachers'], ['students', 'Students'], ['community', 'Community'], ['payments', 'Payments'], ['subscriptions', 'Subscriptions'], ['revenue', 'Revenue'], ['reports', 'Reports'], ['announcements', 'Announcements']] as const;
type Tab = (typeof TABS)[number][0];

export function Admin() {
  useTitle('Admin dashboard');
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.find(([id]) => id === params.get('tab'))?.[0] ?? 'schools';
  const overview = useLoad<AdminOverview>('/admin/overview');
  const audit = useLoad<{ entries: { id: string; at: string; actor: string; action: string }[] }>('/admin/audit');
  const bar = useRef<HTMLDivElement>(null);
  const refresh = () => {
    void overview.reload();
    void audit.reload();
  };
  useOnReturn(refresh);
  const go = (to: Tab) => setParams({ tab: to }, { replace: true });
  const onKey = (event: KeyboardEvent) => {
    const at = TABS.findIndex(([id]) => id === tab);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1 + TABS.length, Home: 0, End: TABS.length - 1 }[event.key];
    const next = to === undefined ? undefined : TABS[to % TABS.length];
    if (!next) return;
    event.preventDefault();
    go(next[0]);
    bar.current?.querySelector<HTMLElement>(`#tab-${next[0]}`)?.focus();
  };
  const o = overview.data;
  const kpis = o ? [
    ['schools', 'Schools', o.schools.total.toLocaleString(), `${o.schools.active.toLocaleString()} active`],
    ['teachers', 'Teachers', o.teachers.total.toLocaleString(), `${o.teachers.active.toLocaleString()} active`],
    ['students', 'Students', o.students.total.toLocaleString(), `${o.students.activeThisWeek.toLocaleString()} active this week`],
    ['mrr', 'Monthly revenue', money(o.mrrCents, o.currency), 'per month, from active plans'],
  ] as const : [];
  return (
    <PageStyles sheets={[adminCss]}>
      <Main className="admin" labelledBy="admin-title">
        <div className="admin__head">
          <div className="admin__title"><h1 id="admin-title">Admin dashboard</h1><span className="powered"><Icon name="i-shield" />Whole platform</span></div>
          <p className="admin__sub">Schools, people, billing and announcements in one place. Every change you make is logged.</p>
        </div>
        {overview.error && !o && <Notice onRetry={refresh}>{overview.error.message}</Notice>}
        {!o && !overview.error && <div aria-busy="true"><span className="sr-only">Loading the admin dashboard</span><div className="skeleton skeleton--bar" /><div className="skeleton" /></div>}
        {o && (
          <div className="content">
            <section className="kpis" aria-label="Platform summary">
              {kpis.map(([id, title, value, note]) => <article key={id} className="kpi" id={`kpi-${id}`}><h2>{title}</h2><p className="kpi__value">{value}</p><p className="kpi__note">{note}</p></article>)}
            </section>
            <div className="tabs" role="tablist" aria-label="Admin sections" ref={bar} onKeyDown={onKey}>
              {TABS.map(([id, label]) => <button key={id} type="button" role="tab" className="tab" id={`tab-${id}`} aria-controls="admin-panel" aria-selected={id === tab} tabIndex={id === tab ? 0 : -1} onClick={() => go(id)}>{label}</button>)}
            </div>
            <section className="panel" id="admin-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} key={tab}>
              {tab === 'schools' && <Schools onChange={refresh} />}
              {(tab === 'teachers' || tab === 'students') && <People kind={tab} onChange={refresh} />}
              {tab === 'community' && <><Review onChange={refresh} /><TutorReports /></>}
              {tab === 'payments' && <Payments onChange={refresh} />}
              {tab === 'subscriptions' && <Subscriptions currency={o.currency} />}
              {tab === 'revenue' && <Revenue />}
              {tab === 'reports' && <Reports onChange={refresh} />}
              {tab === 'announcements' && <News onChange={refresh} />}
            </section>
            <section className="acard activity" aria-labelledby="activity-title">
              <header className="acard__head"><div><h2 id="activity-title">Recent admin activity</h2><p className="acard__sub">Changes, reports and announcements, newest first</p></div></header>
              {audit.error && <Notice onRetry={() => void audit.reload()}>{audit.error.message}</Notice>}
              {audit.data && (audit.data.entries.length === 0 ? <p className="empty">Nothing yet.</p> : (
                <ol className="log">{audit.data.entries.map((e) => <li key={e.id}><time dateTime={e.at}>{when(e.at)}</time><span className="log__text"><span className="log__actor">{e.actor}</span> {e.action.charAt(0).toLowerCase() + e.action.slice(1)}</span></li>)}</ol>
              ))}
            </section>
          </div>
        )}
      </Main>
    </PageStyles>
  );
}
