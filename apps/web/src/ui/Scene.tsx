import { useEffect, useRef, type CSSProperties } from 'react';
import { buildLogoScene, initBackground, initParallax } from '../lib/scene';

/** The slowly turning field of points behind every page. */
export function Background() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current) return;
    const { stop } = initBackground(canvas.current);
    const settle = initParallax();
    return () => {
      stop();
      settle();
    };
  }, []);
  return (
    <>
      <canvas id="bg-canvas" ref={canvas} aria-hidden="true" />
      <div className="vignette" aria-hidden="true" />
    </>
  );
}

/** The 3D M3 logo. */
export function LogoScene({ className, compact = false }: { className: string; compact?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (host) buildLogoScene(host, { compact });
    return () => host?.replaceChildren();
  }, [compact]);
  return <div className={className} ref={ref} aria-hidden="true" />;
}

const FACES = ['front', 'back', 'right', 'left', 'top', 'bottom'] as const;

/** A six-sided box, for the 3D chart. */
export function Cube({ w, h, d, className }: { w: number; h: number; d: number; className: string }) {
  return (
    <div className={`cube ${className}`} style={{ '--w': `${w}px`, '--h': `${h}px`, '--d': `${d}px` } as CSSProperties}>
      {FACES.map((face) => (
        <div key={face} className={`cube__face cube__face--${face}`} />
      ))}
    </div>
  );
}
