import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { buildOnboardingScenes } from '../lib/scene';
import { useSession } from '../lib/session';
import { localStore } from '../lib/store';
import { useTitle } from '../lib/useTitle';
import authCss from '../styles/styles.css?url';
import { Brand } from '../ui/Brand';
import { Icon } from '../ui/Icon';
import { PageStyles } from '../ui/PageStyles';

export const INTRO_SEEN = 'm3ta.onboarding.seen';

const SLIDES = [
  { name: 'Welcome', title: <>Smarter Learning. <span>Brighter Future.</span></>, copy: "M3taLearn is an AI-powered study evaluation platform. It shows you where you're strong, helps you fix what's weak, and gets you to your academic goals faster." },
  { name: 'AI Tutor', title: 'A tutor that explains it your way', copy: 'Stuck on a topic? Ask in plain words and get step-by-step answers. Ask again, even as simply as "explain it like I\'m five", until it clicks.' },
  { name: 'Your progress', title: 'See exactly where you stand', copy: 'Every quiz counts. M3taLearn tracks each subject, flags weak topics and, from SS1 to SS3, shows how your WAEC practice is going, so you know what to work on next.' },
  { name: 'Study momentum', title: 'Build a streak. Keep it going.', copy: 'Each day you get a short list of topics to focus on. Finish them, keep your streak alive and watch your confidence grow.' },
] as const;

/** The 3D objects beside the slides. */
function Stage({ index, onSwipe }: { index: number; onSwipe: (by: 1 | -1) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const start = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const el = host.current;
    if (el) buildOnboardingScenes(el);
    return () => el?.replaceChildren();
  }, []);
  useEffect(() => {
    Array.from(host.current?.children ?? []).forEach((scene, i) => {
      if (scene instanceof HTMLElement) scene.dataset['state'] = i === index ? 'active' : i < index ? 'prev' : 'next';
    });
  }, [index]);
  return (
    <div
      className="ob-stage"
      aria-hidden="true"
      onPointerDown={(e) => { start.current = { x: e.clientX, y: e.clientY }; }}
      onPointerUp={(e) => {
        const dx = e.clientX - start.current.x;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - start.current.y) * 1.5) onSwipe(dx < 0 ? 1 : -1);
      }}
    >
      <div className="floor" />
      <div className="ob-scenes" ref={host} />
    </div>
  );
}

export function Onboarding() {
  useTitle('Welcome');
  const navigate = useNavigate();
  const { state } = useSession();
  const [index, setIndex] = useState(0);
  const last = SLIDES.length - 1;
  const move = (by: number) => setIndex((i) => Math.min(Math.max(i + by, 0), last));
  const finish = () => {
    localStore.set(INTRO_SEEN, '1');
    // Someone replaying the tour is already signed in: take them back. A new visitor needs an account first.
    void navigate(state.status === 'in' ? '/dashboard' : '/signup');
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ArrowRight') move(1);
      if (event.key === 'ArrowLeft') move(-1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <PageStyles sheets={[authCss]}>
      <main id="main" tabIndex={-1}>
        <section className="view view--onboarding" aria-label="Welcome to M3taLearn">
          <header className="ob-top">
            <Brand to="/welcome" />
            <button type="button" className="btn btn--ghost btn--sm" onClick={finish}>Skip intro</button>
          </header>
          <div className="ob-body">
            <Stage index={index} onSwipe={move} />
            <div className="ob-panel">
              <div className="ob-slides" aria-live="polite">
                {SLIDES.map((slide, i) => (
                  <article key={slide.name} className={`ob-slide${i === index ? ' is-active' : ''}`} aria-hidden={i !== index}>
                    {i === 0 && <p className="ob-tagline">AI-powered <i /> Personalized <i /> Results-driven</p>}
                    <h1 className="ob-title">{slide.title}</h1>
                    <p className="ob-copy">{slide.copy}</p>
                  </article>
                ))}
              </div>
              <div className="ob-controls">
                <div className="dots" role="group" aria-label="Choose an intro slide">
                  {SLIDES.map((slide, i) => (
                    <button key={slide.name} type="button" className="dot" aria-label={`Go to slide ${i + 1}: ${slide.name}`} aria-current={i === index ? 'true' : undefined} onClick={() => setIndex(i)} />
                  ))}
                </div>
                <div className="ob-actions">
                  <button type="button" className="btn btn--secondary" id="ob-back" aria-hidden={index === 0} tabIndex={index === 0 ? -1 : 0} onClick={() => move(-1)}>
                    <Icon name="i-arrow-left" /><span className="btn__label">Back</span>
                  </button>
                  <button type="button" className="btn btn--primary" onClick={() => (index === last ? finish() : move(1))}>
                    <span className="btn__label">{index === last ? 'Get started' : 'Next'}</span><Icon name="i-arrow-right" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
    </PageStyles>
  );
}
