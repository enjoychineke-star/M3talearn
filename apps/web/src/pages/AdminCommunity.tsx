import { useState } from 'react';
import { api, messageOf } from '../lib/api';
import { count, when } from '../lib/format';
import { LEVEL_NAMES, type ReviewItem, type ReviewQueue } from '../lib/types';
import { useLoad, useOnReturn } from '../lib/useLoad';
import { shortDate } from '../ui/AdminList';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { useToast } from '../ui/Toasts';

const REASON: Readonly<Record<string, string>> = { unsafe: 'Someone may be in danger', personal: 'Private information', rude: 'Rude or bullying', spam: 'Not about schoolwork' };
const WHERE: Readonly<Record<string, string>> = { visible: 'Still on the page', held: 'Never shown to anyone', hidden: 'Hidden until you decide', deleted: 'Deleted by its author', removed: 'Removed' };
const MUTES = [['0', 'Let them keep posting'], ['7', 'Stop them posting for 7 days'], ['30', 'Stop them posting for 30 days'], ['3650', 'Stop them posting for good']] as const;

function Item({ item, onDone }: { item: ReviewItem; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [mute, setMute] = useState('0');
  const [busy, setBusy] = useState(false);
  const decide = async (action: 'keep' | 'remove') => {
    setBusy(true);
    try {
      await api('POST', '/admin/community/review', { type: item.type, id: item.id, action, muteDays: action === 'keep' ? 0 : Number(mute) });
      toast(action === 'keep' ? 'Kept. Everyone can see it.' : 'Removed.');
    } catch (error) {
      toast(messageOf(error));
    }
    await onDone();
    setBusy(false);
  };
  const box = `mute-${item.id}`;
  return (
    <li className={`ann${item.unsafe ? ' ann--important' : ''}`}>
      <div className="ann__top">
        <h3 className="ann__title">{item.type === 'answer' ? `Answer to: ${item.title}` : item.title}</h3>
        <div className="ann__chips">{item.unsafe && <span className="chip chip--past_due"><Icon name="i-alert" />Look at this first</span>}<span className="chip chip--plain">{WHERE[item.status] ?? item.status}</span></div>
      </div>
      {item.text && <p className="ann__body review__text">{item.text}</p>}
      <div className="ann__meta"><span>By {item.author}{item.teacher ? ', teacher' : item.level ? `, ${LEVEL_NAMES[item.level]}` : ''}</span><span>{when(item.createdAt)}</span></div>
      <ul className="review__reports" aria-label="Reports">{item.reports.map((r, i) => <li key={i}><strong>{r.by === 'site' ? 'Held automatically' : (REASON[r.reason] ?? r.reason)}</strong>{r.detail && `: ${r.detail}`}</li>)}</ul>
      {item.unsafe && <p className="review__care">If a student may be in danger, find them on the Students tab and contact their school or parent now. In an emergency call 112.</p>}
      <div className="review__act">
        <div className="field"><label htmlFor={box}>If you remove it</label><select id={box} value={mute} onChange={(e) => setMute(e.target.value)}>{MUTES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
        <ConfirmButton small label="Remove it" confirm="Press again to remove" name={item.title} disabled={busy} onConfirm={() => void decide('remove')} />
        {item.status === 'held' || item.unsafe
          ? <ConfirmButton small label="Show it to everyone" confirm="Press again to show it" name={item.title} disabled={busy} onConfirm={() => void decide('keep')} />
          : <button type="button" className="btn btn--secondary btn--sm" aria-label={`Keep it: ${item.title}`} disabled={busy} onClick={() => void decide('keep')}>Keep it</button>}
      </div>
    </li>
  );
}

/** Posts and answers waiting for a decision, and people who may not post. */
export function Review({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const { data, error, reload } = useLoad<ReviewQueue>('/admin/community');
  useOnReturn(() => void reload());
  const done = async () => {
    onChange();
    await reload();
  };
  const unmute = async (id: string, name: string) => {
    try {
      await api('POST', `/admin/community/unmute/${id}`);
      toast(`${name} can post again.`);
    } catch (e) {
      toast(messageOf(e));
    }
    await done();
  };
  return (
    <>
      <section className="acard" aria-labelledby="review-title">
        <header className="acard__head"><div><h2 id="review-title">Waiting for you</h2><p className="acard__sub">{data ? count(data.items.length, 'report to decide', 'reports to decide') : 'Reported posts and answers'}. Please look here every day: students are waiting to feel safe.</p></div></header>
        {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
        {!data && !error && <div className="skeleton" aria-hidden="true" />}
        {data?.items.length === 0 && <p className="empty">Nothing to check. All clear.</p>}
        {data && data.items.length > 0 && <ul className="anns">{data.items.map((i) => <Item key={`${i.type}-${i.id}`} item={i} onDone={done} />)}</ul>}
      </section>
      {data && data.muted.length > 0 && (
        <section className="acard" aria-labelledby="muted-title">
          <header className="acard__head"><h2 id="muted-title">Not allowed to post</h2></header>
          <ul className="anns">{data.muted.map((m) => <li key={m.id} className="ann"><div className="ann__top"><span>{m.name}<span className="ann__meta">until {shortDate(m.until)}</span></span><button type="button" className="btn btn--ghost btn--sm" aria-label={`Let ${m.name} post again`} onClick={() => void unmute(m.id, m.name)}>Let them post again</button></div></li>)}</ul>
        </section>
      )}
    </>
  );
}
