import { useState } from 'react';
import { api, messageOf } from '../lib/api';
import { count, when } from '../lib/format';
import { LEVEL_NAMES, type TutorReport } from '../lib/types';
import { useLoad, useOnReturn } from '../lib/useLoad';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { useToast } from '../ui/Toasts';

const REASON: Readonly<Record<string, string>> = { wrong: 'The answer is wrong', unsafe: 'Unsafe or upsetting', other: 'Something else' };

/** Answers from the AI tutor that students pointed out. */
export function TutorReports() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useLoad<{ items: TutorReport[] }>('/admin/tutor-reports');
  useOnReturn(() => void reload());
  const close = async (id: string) => {
    setBusy(true);
    try {
      await api('POST', `/admin/tutor-reports/${id}/close`);
      toast('Closed.');
    } catch (e) {
      toast(messageOf(e));
    }
    await reload();
    setBusy(false);
  };
  return (
    <section className="acard" aria-labelledby="tutor-reports-title">
      <header className="acard__head"><div><h2 id="tutor-reports-title">AI tutor answers</h2><p className="acard__sub">{data ? count(data.items.length, 'answer reported by a student', 'answers reported by students') : 'Answers reported by students'}. You see only the question and the answer they reported.</p></div></header>
      {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
      {!data && !error && <div className="skeleton" aria-hidden="true" />}
      {data?.items.length === 0 && <p className="empty">No answers reported.</p>}
      {data && data.items.length > 0 && (
        <ul className="anns">
          {data.items.map((r) => (
            <li key={r.id} className={`ann${r.reason === 'unsafe' ? ' ann--important' : ''}`}>
              <div className="ann__top"><h3 className="ann__title">{REASON[r.reason] ?? r.reason}</h3>{r.reason === 'unsafe' && <div className="ann__chips"><span className="chip chip--past_due"><Icon name="i-alert" />Look at this first</span></div>}</div>
              {r.detail && <p className="ann__body">{r.detail}</p>}
              <p className="ann__body review__text"><strong>Question:</strong> {r.question}</p>
              <p className="ann__body review__text"><strong>Answer:</strong> {r.answer}</p>
              <div className="ann__meta"><span>From {r.student}{r.level ? `, ${LEVEL_NAMES[r.level]}` : ''}</span><span>{when(r.createdAt)}</span></div>
              {r.reason === 'unsafe' && <p className="review__care">If the student may be in danger, find them on the Students tab and contact their school or parent now. In an emergency call 112.</p>}
              <div className="review__act"><button type="button" className="btn btn--secondary btn--sm" aria-label={`Close the report from ${r.student}`} disabled={busy} onClick={() => void close(r.id)}>Close this report</button></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
