import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { useSession } from '../lib/session';
import { useTitle } from '../lib/useTitle';
import { Panel } from './AuthLayout';

type Answer = 'checking' | 'paid' | 'pending' | 'refunded' | 'review' | 'unknown' | { problem: string };
const TRIES = 8;
const WAIT_MS = 4000;

const SAY: Readonly<Record<Exclude<Answer, { problem: string }>, [title: string, text: string]>> = {
  checking: ['Checking your payment', 'This takes a few seconds. Keep this page open.'],
  paid: ['Payment received', 'Thank you. The plan is active now, and a receipt is on its way by email.'],
  pending: ['We have not received it yet', 'If you paid by transfer or USSD it can take a few minutes. The plan starts by itself when the money arrives, even if you close this page.'],
  refunded: ['This payment was refunded', 'The money is on its way back to whoever paid, and the plan it bought has ended.'],
  review: ['We are checking this payment', 'Something about it did not match. An admin will look at it. Please do not pay again.'],
  unknown: ['We do not know this payment', 'Check that you opened the whole link.'],
};

/** Where Paystack sends people back to. Open to everyone, because a parent may have paid. */
export function Paid() {
  useTitle('Your payment');
  const { reference = '' } = useParams();
  const { state } = useSession();
  const [answer, setAnswer] = useState<Answer>('checking');
  const [round, setRound] = useState(0);
  const ask = useCallback(async (): Promise<Answer> => {
    try {
      return (await api<{ status: 'paid' | 'pending' | 'refunded' | 'review' }>('POST', `/payments/${encodeURIComponent(reference)}/confirm`, {}, 30_000)).status;
    } catch (error) {
      return error instanceof ApiError && (error.status === 404 || error.status === 422) ? 'unknown' : { problem: messageOf(error) };
    }
  }, [reference]);
  useEffect(() => {
    let live = true;
    let timer = 0;
    const run = async (left: number) => {
      const next = await ask();
      if (!live) return;
      if (next === 'pending' && left > 1) timer = window.setTimeout(() => void run(left - 1), WAIT_MS);
      else setAnswer(next);
    };
    setAnswer('checking');
    void run(TRIES);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [ask, round]);

  const [title, text] = typeof answer === 'object' ? ['We could not check your payment', answer.problem] : SAY[answer];
  const again = answer === 'pending' || typeof answer === 'object';
  return (
    <Panel key={title}>
      <header className="panel__head">
        <h1 tabIndex={-1}>{title}</h1>
        <p role="status">{text}</p>
      </header>
      {again && <button type="button" className="btn btn--primary btn--block" onClick={() => setRound(round + 1)}>Check again</button>}
      {answer !== 'checking' && (state.status === 'in'
        ? <Link className={`btn btn--block ${again ? 'btn--ghost' : 'btn--primary'}`} to={answer === 'paid' ? '/dashboard' : '/billing'}>{answer === 'paid' ? 'Go to the dashboard' : 'Go to your plan'}</Link>
        : answer === 'paid' && <p>You can close this page.</p>)}
    </Panel>
  );
}
