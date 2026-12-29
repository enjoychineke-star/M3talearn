import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { api, whenPlanNeeded } from '../lib/api';
import { count } from '../lib/format';
import type { Access } from '../lib/types';
import { Icon } from './Icon';

/** From this many free days left, every page says so. */
const WARN_DAYS = 5;

/** Tells a student that their free days are ending or over, and where to get a plan. */
export function AccessBar() {
  const { pathname } = useLocation();
  const [access, setAccess] = useState<Access | null>(null);
  const bar = useRef<HTMLElement>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let live = true;
    api<Access>('GET', '/access').then((a) => { if (live) setAccess(a); }, () => undefined); // the page works without it
    return () => {
      live = false;
    };
  }, [asked]);
  // Something they pressed needs a plan: bring this into view, because it has the way forward.
  useEffect(() => whenPlanNeeded(() => setAsked((n) => n + 1)), []);
  useEffect(() => {
    if (asked > 0 && access?.state === 'ended') bar.current?.scrollIntoView?.({ block: 'center' });
  }, [asked, access]);

  if (!access || pathname === '/billing') return null;
  const left = access.until ? Math.ceil((Date.parse(access.until) - Date.now()) / 86_400_000) : 0;
  if (access.state !== 'ended' && !(access.state === 'trial' && left <= WARN_DAYS)) return null;
  return (
    <section ref={bar} className="announce announce--important access" aria-label="Your plan">
      <Icon name="i-clock" />
      <div className="announce__text">
        <strong>{access.state === 'ended' ? 'Your free days are over' : `${count(Math.max(left, 1), 'free day')} left`}</strong>
        <p>{access.state === 'ended' ? 'Your work is safe, and you can still read and revise it. New quizzes, notes, flashcards and the AI Tutor need a plan.' : 'After that, new quizzes, notes, flashcards and the AI Tutor need a plan.'}</p>
      </div>
      <Link className="btn btn--primary btn--sm" to="/billing"><span className="btn__label">See the plan</span></Link>
    </section>
  );
}
