import { useState } from 'react';
import { api, messageOf } from '../lib/api';
import { count } from '../lib/format';
import { leaveFor } from '../lib/leave';
import { useUser } from '../lib/session';
import type { BillingPage, Order } from '../lib/types';
import { useLoad, useOnReturn } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import billingCss from '../styles/billing.css?url';
import studykitCss from '../styles/studykit.css?url';
import { money, shortDate } from '../ui/AdminList';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';

const naira = (kobo: number): string => money(kobo, 'NGN', true);
const DAY = 86_400_000;
const STATE: Readonly<Record<Order['status'], string>> = { pending: 'Not paid yet', paid: 'Paid', refunded: 'Refunded', review: 'Being checked', expired: 'Not paid' };
const PAID_FOR = ['Quizzes and mock papers, as many as you like', 'The AI Tutor, with photos and voice', 'New notes and flashcards, and saving shared ones', 'New study plans'];
const ALWAYS_FREE = ['Everything you already made', 'Your results, analytics and My path', 'Quizzes your teacher sets', 'Asking and answering in the community'];

/** What access someone has, in one sentence. */
function standing(page: BillingPage): { title: string; text: string } {
  const { access } = page;
  const until = access.until ? shortDate(access.until) : null;
  switch (access.state) {
    case 'plan': return { title: 'Your plan is active', text: until ? `Everything is open until ${until}.` : 'Everything is open.' };
    case 'school': return { title: 'Your school has paid for you', text: `${access.school ?? 'Your school'} covers your plan${until ? ` until ${until}` : ''}. You do not need to pay.` };
    case 'trial': return { title: 'You are on your free days', text: `Everything is open until ${until ?? 'your free days end'}. After that, some things need a plan.` };
    case 'ended': return { title: 'Your free days are over', text: 'Everything you made is still here. Get a plan to make new quizzes, notes and flashcards and to use the AI Tutor.' };
    default: return { title: 'Everything is open', text: 'You do not need to pay for anything.' };
  }
}

/** Makes a payment, then goes to Paystack or gives a link for someone else to pay with. */
function usePay() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const start = async (body: { kind: 'renew' | 'add'; seats: number }): Promise<string | null> => {
    setBusy(true);
    setProblem('');
    try {
      return (await api<{ url: string }>('POST', '/payments/checkout', body, 30_000)).url;
    } catch (error) {
      setProblem(messageOf(error));
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, start };
}

function PayLink({ url }: { url: string }) {
  const [said, setSaid] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setSaid('Copied.');
    } catch {
      setSaid('Select the link and copy it.');
    }
  };
  return (
    <div className="paylink">
      <div className="field"><label htmlFor="pay-link">Link for your parent or guardian</label><input id="pay-link" type="text" readOnly value={url} onFocus={(e) => e.target.select()} /></div>
      <button type="button" className="btn btn--secondary btn--sm" onClick={() => void copy()}><Icon name="i-copy" /><span className="btn__label">Copy link</span></button>
      <p className="paylink__note" role="status">{said || 'They do not need an account. Your plan starts by itself once they have paid. If the link stops working, come back and make a new one.'}</p>
    </div>
  );
}

function StudentPlan({ page }: { page: BillingPage }) {
  const { busy, problem, start } = usePay();
  const [link, setLink] = useState('');
  const { state } = page.access;
  const pay = async (self: boolean) => {
    const url = await start({ kind: 'renew', seats: 1 });
    if (!url) return;
    if (self) leaveFor(url);
    else setLink(url);
  };
  return (
    <section className="acard plan-card" aria-labelledby="plan-title">
      <h2 id="plan-title">Student plan</h2>
      <p className="price"><strong>{naira(page.price.studentKobo)}</strong> for {page.periodDays} days</p>
      <div className="plan-card__lists">
        <div><h3>With a plan</h3><ul className="ticks">{PAID_FOR.map((x) => <li key={x}><Icon name="i-check" />{x}</li>)}</ul></div>
        <div><h3>Always free</h3><ul className="ticks">{ALWAYS_FREE.map((x) => <li key={x}><Icon name="i-check" />{x}</li>)}</ul></div>
      </div>
      {state === 'school' ? <p className="plan-card__note">Your school already covers this.</p> : (
        <>
          <p className="plan-card__ask"><Icon name="i-shield" />Ask your parent or guardian before you pay.</p>
          <p className="field__error" role="alert">{problem}</p>
          <div className="actions">
            <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void pay(true)}><span className="btn__label">{state === 'plan' ? 'Pay for another' : 'Pay for'} {page.periodDays} days</span><Icon name="i-arrow-right" /></button>
            <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => void pay(false)}><Icon name="i-link" /><span className="btn__label">Get a link for a parent</span></button>
          </div>
          {link && <PayLink url={link} />}
          <p className="plan-card__note">You pay on Paystack’s page. M3taLearn never sees your card details. You pay once: nothing is taken again by itself.{state === 'trial' ? ' If you pay now, your 30 days start today.' : state === 'plan' ? ' The new days start when your current ones end.' : ''}</p>
        </>
      )}
    </section>
  );
}

function SchoolPlan({ page, school }: { page: BillingPage; school: NonNullable<BillingPage['school']> }) {
  const { busy, problem, start } = usePay();
  const running = school.seats > 0 && school.until !== null;
  const [kind, setKind] = useState<'renew' | 'add'>(running && school.students > school.seats ? 'add' : 'renew');
  const [text, setText] = useState(String(Math.max(1, kind === 'add' ? school.students - school.seats : school.students)));
  const [wrong, setWrong] = useState('');
  const seats = Number(text);
  const valid = Number.isInteger(seats) && seats >= 1 && seats <= 5000;
  const days = kind === 'add' && school.until ? Math.max(1, Math.ceil((Date.parse(school.until) - Date.now()) / DAY)) : page.periodDays;
  const total = Math.max(10_000, Math.ceil((page.price.seatKobo * seats * days) / page.periodDays));
  const pay = async () => {
    if (!valid) return setWrong('Enter a whole number from 1 to 5,000.');
    const url = await start({ kind, seats });
    if (url) leaveFor(url);
  };
  const choose = (next: 'renew' | 'add') => {
    setKind(next);
    setWrong('');
    setText(String(Math.max(1, next === 'add' ? school.students - school.seats : school.students)));
  };
  return (
    <section className="acard plan-card" aria-labelledby="plan-title">
      <h2 id="plan-title">School plan for {school.name}</h2>
      <p className="price"><strong>{naira(page.price.seatKobo)}</strong> per student for {page.periodDays} days</p>
      <dl className="facts">
        <div><dt>Students in your school</dt><dd>{school.students.toLocaleString()}</dd></div>
        <div><dt>Places paid for</dt><dd>{school.until ? school.seats.toLocaleString() : 'None'}</dd></div>
        <div><dt>Paid until</dt><dd>{school.until ? shortDate(school.until) : 'Not paid yet'}</dd></div>
      </dl>
      {school.until && school.students > school.seats && <p className="plan-card__ask"><Icon name="i-alert" />{count(school.students - school.seats, 'student has', 'students have')} no place. Places go to the students who joined first.</p>}
      {school.arranged ? <p className="plan-card__note">This plan was arranged with us directly, so there is nothing to pay here.</p> : (
        <form noValidate onSubmit={(e) => { e.preventDefault(); void pay(); }}>
          {running && (
            <fieldset className="kinds">
              <legend>What do you want to pay for?</legend>
              <label><input type="radio" name="kind" checked={kind === 'renew'} onChange={() => choose('renew')} /><span>Another {page.periodDays} days</span></label>
              <label><input type="radio" name="kind" checked={kind === 'add'} onChange={() => choose('add')} /><span>More places until {shortDate(school.until ?? '')}</span></label>
            </fieldset>
          )}
          <div className="field seats">
            <label htmlFor="seats">{kind === 'add' ? 'Places to add' : 'Number of students'}</label>
            <input id="seats" type="text" inputMode="numeric" autoComplete="off" value={text} aria-invalid={wrong ? true : undefined} aria-describedby="seats-error" onChange={(e) => { setText(e.target.value.trim()); setWrong(''); }} />
            <p className="field__error" id="seats-error" role="alert">{wrong || problem}</p>
          </div>
          <p className="total" aria-live="polite">{valid && <>Total: <strong>{naira(total)}</strong>{kind === 'add' && ` for the ${count(days, 'day')} left`}</>}</p>
          <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">Pay with Paystack</span><Icon name="i-arrow-right" /></button>
          <p className="plan-card__note">You pay on Paystack’s page, by card, transfer or USSD. You pay once: nothing is taken again by itself.</p>
        </form>
      )}
    </section>
  );
}

export function Billing() {
  const { role } = useUser();
  const teacher = role === 'teacher';
  useTitle(teacher ? 'School plan' : 'My plan');
  const { data: page, error, reload } = useLoad<BillingPage>('/plan');
  // They may have paid in another tab.
  useOnReturn(() => void reload());
  const now = page && standing(page);
  return (
    <PageStyles sheets={[studykitCss, billingCss]}>
      <Main className="billing" labelledBy="billing-title">
        <div className="billing__head">
          <h1 id="billing-title" tabIndex={-1}>{teacher ? 'School plan' : 'My plan'}</h1>
          <p>{teacher ? 'Teachers use M3taLearn for free. A school plan opens everything for its students.' : 'See what you have, and pay for more days when you need them.'}</p>
        </div>
        {error && !page && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
        {!page && !error && <p className="status" role="status">Loading your plan…</p>}
        {page && now && (
          <div className="billing__body">
            {page.testMode && <p className="test-mode" role="note"><Icon name="i-alert" />Test mode: no real money moves.</p>}
            {!teacher && <section className={`acard standing standing--${page.access.state}`} aria-labelledby="standing-title"><h2 id="standing-title">{now.title}</h2><p>{now.text}</p></section>}
            {!page.enabled ? (teacher && <section className="acard"><h2>Everything is open</h2><p className="plan-card__note">Payments are not switched on, so your students can use everything for free.</p></section>)
              : !teacher ? <StudentPlan page={page} />
              : page.school ? <SchoolPlan key={`${page.school.until}-${page.school.seats}`} page={page} school={page.school} />
              : <section className="acard"><h2>You are not linked to a school yet</h2><p className="plan-card__note">Ask an M3taLearn admin to add you to your school. Then you can pay for its students here.</p></section>}
            {page.orders.length > 0 && (
              <section className="acard" aria-labelledby="orders-title">
                <h2 id="orders-title">Payments</h2>
                <ul className="orders">
                  {page.orders.map((o) => (
                    <li key={o.id}>
                      <div><strong>{naira(o.amountKobo)}</strong><span>{o.forSchool ? `${count(o.seats, o.kind === 'add' ? 'added place' : 'student')}` : 'Student plan'} · {shortDate(o.createdAt)}{o.startsAt && o.endsAt && o.status === 'paid' ? ` · covers ${shortDate(o.startsAt)} to ${shortDate(o.endsAt)}` : ''}</span><span className="orders__ref">{o.reference}</span></div>
                      <div className="orders__end"><span className={`badge order--${o.status}`}>{STATE[o.status]}{o.testMode ? ' (test)' : ''}</span>{o.checkoutUrl && <a className="btn btn--ghost btn--sm" href={o.checkoutUrl}><span className="btn__label">Finish paying</span></a>}</div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </Main>
    </PageStyles>
  );
}
