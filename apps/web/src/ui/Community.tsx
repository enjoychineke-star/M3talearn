import { useId, useState, type FormEvent } from 'react';
import { api, messageOf } from '../lib/api';
import { LEVEL_NAMES, type Author, type PostKind } from '../lib/types';
import { ConfirmButton } from './ConfirmButton';
import { Icon } from './Icon';
import type { IconName } from './icon-names';
import { useToast } from './Toasts';

export const KIND: Readonly<Record<PostKind, [label: string, icon: IconName]>> = {
  question: ['Question', 'i-bulb'], note: ['Shared note', 'i-notes'], deck: ['Shared flashcards', 'i-cards'], challenge: ['Quiz challenge', 'i-target'],
};
export function KindBadge({ kind }: { kind: PostKind }) {
  const [label, icon] = KIND[kind];
  return <span className={`badge kind kind--${kind}`}><Icon name={icon} />{label}</span>;
}

export const nameOf = (a: Author): string => `${a.me ? 'You' : a.name}${a.teacher ? ', teacher' : a.level ? `, ${LEVEL_NAMES[a.level]}` : ''}`;

/** "5 min ago", "Yesterday", "12 Dec" */
export function since(iso: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  if (minutes < 2880) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(new Date(iso));
}

export interface Target { type: 'post' | 'answer'; id: string }

export function Helpful({ target, helpful, voted, mine }: { target: Target; helpful: number; voted: boolean; mine: boolean }) {
  const toast = useToast();
  const [now, setNow] = useState({ helpful, voted });
  const [busy, setBusy] = useState(false);
  if (mine) return <span className="helped">{helpful === 0 ? 'Nobody has marked this as helpful yet' : `Helped ${helpful}`}</span>;
  const press = async () => {
    setBusy(true);
    try {
      setNow(await api<{ helpful: number; voted: boolean }>('POST', '/community/helpful', target));
    } catch (error) {
      toast(messageOf(error));
    }
    setBusy(false);
  };
  return <button type="button" className={`btn btn--sm ${now.voted ? 'btn--secondary' : 'btn--ghost'}`} aria-pressed={now.voted} disabled={busy} onClick={() => void press()}><Icon name="i-up" /><span className="btn__label">This helped me ({now.helpful})</span></button>;
}

const REASONS = [['unsafe', 'Someone may be in danger, or is being harmed'], ['personal', 'It shares contact details or private information'], ['rude', 'It is rude, or bullying someone'], ['spam', 'It is not about schoolwork']] as const;

/** Delete for your own; report and block for everyone else's. `onGone` runs when it should leave the screen. */
export function Safety({ target, author, onGone }: { target: Target; author: Author; onGone: () => void }) {
  const toast = useToast();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (path: string, body: object, said: string, gone: boolean) => {
    setBusy(true);
    try {
      await api('POST', `/community/${path}`, { ...target, ...body });
      toast(said);
      setOpen(false);
      if (gone) onGone();
    } catch (error) {
      setProblem(messageOf(error));
      if (!open) toast(messageOf(error));
    }
    setBusy(false);
  };
  if (author.me) return <ConfirmButton small label="Delete" disabled={busy} onConfirm={() => void send('delete', {}, 'Deleted.', true)} />;
  const report = (event: FormEvent) => {
    event.preventDefault();
    if (!reason) return setProblem('Choose what is wrong.');
    void send('report', { reason, detail: detail.trim() }, 'Thank you. An admin will look at it.', reason === 'unsafe');
  };
  return (
    <div className="safety">
      <button type="button" className="btn btn--ghost btn--sm" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); setProblem(''); }}><Icon name="i-shield" /><span className="btn__label">Report or block</span></button>
      {open && (
        <form id={id} className="safety__form" noValidate onSubmit={report}>
          <fieldset>
            <legend>What is wrong with this {target.type}?</legend>
            {REASONS.map(([value, label]) => <label key={value} className="pick"><input type="radio" name={`${id}-r`} value={value} checked={reason === value} onChange={() => { setReason(value); setProblem(''); }} /><span>{label}</span></label>)}
          </fieldset>
          {reason === 'unsafe' && <p className="safety__help">If anyone is in danger right now, tell an adult you trust or call 112.</p>}
          <div className="field"><label htmlFor={`${id}-d`}>Anything to add? (optional)</label><textarea id={`${id}-d`} rows={2} maxLength={500} value={detail} onChange={(e) => setDetail(e.target.value)} /></div>
          <p className="field__error" role="alert">{problem}</p>
          <div className="actions">
            <button type="submit" className="btn btn--primary btn--sm" disabled={busy}><span className="btn__label">Send report</span></button>
            <ConfirmButton small label={`Block ${author.name}`} confirm={`Press again to block ${author.name}`} disabled={busy} onConfirm={() => void send('block', {}, `You and ${author.name} no longer see each other here.`, true)} />
          </div>
          <p className="safety__help">They are never told who reported or blocked them.</p>
        </form>
      )}
    </div>
  );
}

export const RULES = [
  'Never share a phone number, an address, a link or a social media name, yours or anyone else’s.',
  'Be kind. No insults, no bullying.',
  'Keep it about schoolwork. Explain, do not just give answers.',
  'If something worries you, report it and tell an adult you trust.',
];
export function Rules({ onAgree }: { onAgree: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const agree = async () => {
    setBusy(true);
    try {
      await api('POST', '/community/agree');
      onAgree();
    } catch (error) {
      setProblem(messageOf(error));
    }
    setBusy(false);
  };
  return (
    <section className="acard rules" aria-labelledby="rules-title">
      <h2 id="rules-title">Before you post</h2>
      <p>Others see only your first name and your class. Four rules keep everyone safe:</p>
      <ol>{RULES.map((r) => <li key={r}>{r}</li>)}</ol>
      <p className="field__error" role="alert">{problem}</p>
      <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void agree()}><span className="btn__label">I will follow the rules</span></button>
    </section>
  );
}
