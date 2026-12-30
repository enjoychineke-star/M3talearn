import { useId, useState, type FormEvent } from 'react';
import { api, messageOf } from '../lib/api';
import { useToast } from './Toasts';
import { Icon } from './Icon';

const REASONS = [['wrong', 'I think it is wrong'], ['unsafe', 'It is unsafe or upsetting'], ['other', 'Something else']] as const;

/** Lets a student tell the team about an answer from the AI. */
export function ReportAnswer({ answer }: { answer: string }) {
  const toast = useToast();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [reason, setReason] = useState('');
  const [detail, setDetail] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!reason) return setProblem('Choose what is wrong.');
    setBusy(true);
    try {
      await api('POST', '/tutor/report', { answer, reason, detail: detail.trim() });
      toast('Thank you. The team will look at it.');
      setSent(true);
    } catch (error) {
      setProblem(messageOf(error));
    }
    setBusy(false);
  };
  if (sent) return <p className="msg__stopped">You reported this answer.</p>;
  return (
    <>
      <button type="button" className="listen" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); setProblem(''); }}><Icon name="i-shield" /><span>Report</span></button>
      {open && (
        <form id={id} className="report" noValidate onSubmit={(e) => void send(e)}>
          <fieldset>
            <legend>What is wrong with this answer?</legend>
            {REASONS.map(([value, label]) => <label key={value} className="report__pick"><input type="radio" name={`${id}-r`} value={value} checked={reason === value} onChange={() => { setReason(value); setProblem(''); }} /><span>{label}</span></label>)}
          </fieldset>
          {reason === 'unsafe' && <p className="report__note">If anyone is in danger right now, tell an adult you trust or call 112.</p>}
          <div className="field"><label htmlFor={`${id}-d`}>Anything to add? (optional)</label><textarea id={`${id}-d`} rows={2} maxLength={500} value={detail} onChange={(e) => setDetail(e.target.value)} /></div>
          <p className="report__note">The M3taLearn team will see your name, your question and this answer, not the rest of your chat.</p>
          <p className="field__error" role="alert">{problem}</p>
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy}><span className="btn__label">Send report</span></button>
        </form>
      )}
    </>
  );
}
