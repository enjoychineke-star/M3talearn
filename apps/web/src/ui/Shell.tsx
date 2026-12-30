import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { api, messageOf } from '../lib/api';
import { initials } from '../lib/format';
import { useSession, useUser } from '../lib/session';
import { localStore } from '../lib/store';
import { LEVEL_NAMES, type Announcement, type Level, type Role } from '../lib/types';
import shellCss from '../styles/shell.css?url';
import { AccessBar } from './AccessBar';
import { Brand } from './Brand';
import { Icon } from './Icon';
import type { IconName } from './icon-names';
import { PageStyles } from './PageStyles';
import { useToast } from './Toasts';

interface NavItem { to: string; label: string; icon: IconName;
  /** Only for this class. */
  only?: Level }
const SETTINGS: NavItem = { to: '/settings', label: 'Settings', icon: 'i-settings' };
/** Only sections that work are listed. The rest join as they are rebuilt. */
const NAV: Readonly<Record<Role, readonly NavItem[]>> = {
  student: [
    { to: '/dashboard', label: 'Dashboard', icon: 'i-dashboard' },
    { to: '/plan', label: 'Study plan', icon: 'i-calendar' },
    { to: '/quiz', label: 'Quizzes', icon: 'i-quiz' },
    { to: '/exam-year', label: 'My exam year', icon: 'i-flame', only: 'ss3' },
    { to: '/waec', label: 'WAEC practice', icon: 'i-check', only: 'ss3' },
    { to: '/jamb', label: 'JAMB practice', icon: 'i-target', only: 'ss3' },
    { to: '/analytics', label: 'Analytics', icon: 'i-analytics' },
    { to: '/tutor', label: 'AI Tutor', icon: 'i-tutor' },
    { to: '/notes', label: 'Notes', icon: 'i-notes' },
    { to: '/flashcards', label: 'Flashcards', icon: 'i-cards' },
    { to: '/path', label: 'My path', icon: 'i-cap' },
    { to: '/community', label: 'Community', icon: 'i-community' },
    { to: '/classes', label: 'My classes', icon: 'i-class' },
    { to: '/billing', label: 'My plan', icon: 'i-star' },
    SETTINGS,
  ],
  teacher: [{ to: '/dashboard', label: 'Teacher dashboard', icon: 'i-class' }, { to: '/questions', label: 'Question bank', icon: 'i-quiz' }, { to: '/community', label: 'Community', icon: 'i-community' }, { to: '/billing', label: 'School plan', icon: 'i-star' }, SETTINGS],
  admin: [{ to: '/dashboard', label: 'Admin dashboard', icon: 'i-admin' }, { to: '/questions', label: 'Question bank', icon: 'i-quiz' }, SETTINGS],
};

const DISMISSED = 'm3ta.announcements.dismissed';
const dismissedIds = (): string[] => {
  try {
    const ids: unknown = JSON.parse(localStore.get(DISMISSED) ?? '[]');
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

/** News from the admins, at the top of the page until dismissed. */
function Announcements() {
  const [notices, setNotices] = useState<Announcement[]>([]);
  useEffect(() => {
    let live = true;
    api<{ announcements: Announcement[] }>('GET', '/announcements').then(
      (r) => {
        const seen = new Set(dismissedIds());
        if (live) setNotices(r.announcements.filter((n) => !seen.has(n.id)).slice(0, 3));
      },
      () => undefined, // the page works without them
    );
    return () => {
      live = false;
    };
  }, []);
  if (notices.length === 0) return null;
  const dismiss = (id: string) => {
    localStore.set(DISMISSED, JSON.stringify([...dismissedIds(), id].slice(-200)));
    setNotices((now) => now.filter((n) => n.id !== id));
  };
  return (
    <div className="announce-wrap">
      {notices.map((n) => (
        <section key={n.id} className={`announce announce--${n.level}`} aria-label={`Announcement: ${n.title}`}>
          <Icon name={n.level === 'important' ? 'i-alert' : 'i-spark'} />
          <div className="announce__text"><strong>{n.title}</strong><p>{n.body}</p></div>
          <button type="button" className="announce__close" aria-label={`Dismiss announcement: ${n.title}`} onClick={() => dismiss(n.id)}><Icon name="i-close" /></button>
        </section>
      ))}
    </div>
  );
}

function useToday(): string {
  const text = () => new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  const [today, setToday] = useState(text);
  useEffect(() => {
    const refresh = () => setToday(text());
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);
  return today;
}

const COMPACT = '(max-width: 899px)';
function useCompact(): boolean {
  const [compact, setCompact] = useState(() => window.matchMedia(COMPACT).matches);
  useEffect(() => {
    const query = window.matchMedia(COMPACT);
    const on = () => setCompact(query.matches);
    query.addEventListener('change', on);
    return () => query.removeEventListener('change', on);
  }, []);
  return compact;
}

/** Sidebar, top bar and, on small screens, the drawer. Wraps every signed-in page. */
export function Shell({ children }: { children: ReactNode }) {
  const user = useUser();
  const { signOut } = useSession();
  const toast = useToast();
  const today = useToday();
  const compact = useCompact();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const side = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const drawer = compact && open;

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!drawer) return;
    const button = menu.current;
    side.current?.querySelector<HTMLElement>('.nav__item')?.focus();
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
      if (event.key !== 'Tab') return;
      const stops = Array.from(side.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? []);
      const edge = event.shiftKey ? stops[0] : stops.at(-1);
      if (document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      button?.focus();
    };
  }, [drawer]);

  const leave = async () => {
    setLeaving(true);
    try {
      await signOut();
    } catch (error) {
      setLeaving(false);
      toast(messageOf(error));
    }
  };

  const roleLabel = user.role === 'student' ? (user.level ? LEVEL_NAMES[user.level] : 'Student') : user.role === 'teacher' ? 'Teacher' : 'Admin';
  return (
    <PageStyles sheets={[shellCss]}>
      <div className="shell">
        <aside ref={side} className={`side${drawer ? ' is-open' : ''}`} id="side" aria-label="Main" inert={compact && !open}>
          <div className="side__top">
            <Brand to="/dashboard" />
            <button type="button" className="icon-btn side__close" aria-label="Close menu" onClick={() => setOpen(false)}><Icon name="i-close" /></button>
          </div>
          <nav className="nav" aria-label="Sections">
            {NAV[user.role].filter((item) => !item.only || item.only === user.level).map((item) => (
              <NavLink key={item.to} className="nav__item" to={item.to}><Icon name={item.icon} /><span>{item.label}</span></NavLink>
            ))}
          </nav>
          <NavLink className="side__tour" to="/welcome"><Icon name="i-refresh" /><span>Replay welcome tour</span></NavLink>
        </aside>
        <div className="scrim" hidden={!drawer} onClick={() => setOpen(false)} />
        <div className="main">
          <header className="topbar">
            <button ref={menu} type="button" className="icon-btn menu-btn" aria-label="Open menu" aria-expanded={drawer} aria-controls="side" onClick={() => setOpen(true)}><Icon name="i-menu" /></button>
            <p className="topbar__date">{today}</p>
            <div className="user">
              <span className="user__avatar" aria-hidden="true">{initials(user.name)}</span>
              <span className="user__meta"><strong>{user.name}</strong><small>{roleLabel}</small></span>
              <button type="button" className="btn btn--ghost btn--sm" disabled={leaving} onClick={() => void leave()}><Icon name="i-logout" /><span>Sign out</span></button>
            </div>
          </header>
          {children}
        </div>
      </div>
    </PageStyles>
  );
}

/** The page's main area, with any announcements first. */
export function Main({ className, labelledBy, children }: { className?: string; labelledBy?: string; children: ReactNode }) {
  const { role } = useUser();
  return (
    <main id="main" className={className} tabIndex={-1} aria-labelledby={labelledBy}>
      {role === 'student' && <AccessBar />}
      {role !== 'admin' && <Announcements />}
      {children}
    </main>
  );
}
