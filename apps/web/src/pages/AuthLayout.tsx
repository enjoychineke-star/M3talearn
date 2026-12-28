import { useEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { reducedMotion } from '../lib/format';
import authCss from '../styles/styles.css?url';
import { Brand } from '../ui/Brand';
import { PageStyles } from '../ui/PageStyles';
import { LogoScene } from '../ui/Scene';

const EASE = 'cubic-bezier(0.22, 0.9, 0.24, 1)';

/** One face of the sign-in card. Turns into view, then moves focus to its heading. */
export function Panel({ children, center = false }: { children: ReactNode; center?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    panel.querySelector<HTMLElement>('h1[tabindex]')?.focus({ preventScroll: true });
    if (reducedMotion() || typeof panel.animate !== 'function') return;
    const turn = panel.animate([{ opacity: 0, transform: 'rotateY(-14deg) translateZ(-60px) translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 520, easing: EASE });
    return () => turn.cancel();
  }, []);
  return <section className={`panel${center ? ' panel--center' : ''}`} ref={ref}>{children}</section>;
}

export function AuthLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <PageStyles sheets={[authCss]}>
      <main id="main" tabIndex={-1}>
        <section className="view view--auth" aria-label="Your M3taLearn account">
          <aside className="brand-panel">
            <Brand to="/welcome" />
            <LogoScene className="brand-scene" />
            <div className="brand-copy">
              <p className="brand-copy__title">Smarter Learning. <span>Brighter Future.</span></p>
              <ul className="chips" aria-label="What's inside">
                <li>AI Tutor</li><li>Quizzes for your class</li><li>Daily focus</li><li>WAEC practice</li>
              </ul>
              <blockquote className="quote">Small steps every day lead to big results.</blockquote>
            </div>
          </aside>
          <div className="auth-wrap">
            <div className="mobile-hero" aria-hidden="true"><LogoScene className="mobile-logo" /></div>
            <div className="auth-card" key={pathname}>
              {children}
              <footer className="auth-foot">
                <Link className="link" to="/welcome">Replay intro</Link>
                <span>Protected by encrypted sign-in</span>
              </footer>
            </div>
          </div>
        </section>
      </main>
    </PageStyles>
  );
}
