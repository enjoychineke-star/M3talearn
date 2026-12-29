import type { Look } from './look';
import { pointer, prefersReducedMotion } from './scene';

export type SceneName = Exclude<Look['scene'], 'off'>;
interface Stage { ctx: CanvasRenderingContext2D; width: number; height: number; light: boolean; ink: (name: InkName, alpha: number) => string }
const INKS = ['muted', 'accent', 'teal', 'warn', 'danger', 'ok'] as const;
type InkName = (typeof INKS)[number];
type Draw = (time: number) => void;
type Point = readonly [x: number, y: number, z: number];

const spin = ([x, y, z]: Point, yaw: number, pitch: number): Point => {
  const x1 = x * Math.cos(yaw) - z * Math.sin(yaw);
  const z1 = x * Math.sin(yaw) + z * Math.cos(yaw);
  return [x1, y * Math.cos(pitch) - z1 * Math.sin(pitch), y * Math.sin(pitch) + z1 * Math.cos(pitch)];
};
const line = (ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void => {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
};
const dot = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void => {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
};
const between = (low: number, high: number): number => low + Math.random() * (high - low);

/** The original: a slowly turning cloud of points, joined where they come close. */
function stars({ ctx, width, height, ink }: Stage): Draw {
  const count = Math.max(36, Math.min(96, Math.round((width * height) / 20000)));
  const points = Array.from({ length: count }, () => ({ at: [between(-1, 1), between(-1, 1), between(-1, 1)] as Point, r: between(0.7, 2) }));
  const spread = Math.min(Math.max(width, height) * 0.62, 720);
  return (time) => {
    const yaw = time * 0.00004 + pointer.x * 0.35;
    const pitch = 0.25 + pointer.y * 0.18;
    const seen = points.map(({ at, r }) => {
      const [x, y, z] = spin(at, yaw, pitch);
      const scale = 900 / (900 + z * spread);
      return { x, y, z, sx: width / 2 + x * spread * scale, sy: height / 2 + y * spread * scale, far: (z + 1) / 2, r: r * scale };
    });
    ctx.lineWidth = 1;
    seen.forEach((a, i) => {
      for (const b of seen.slice(i + 1)) {
        const gap = (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
        if (gap >= 0.1) continue;
        ctx.strokeStyle = ink('accent', (1 - gap / 0.1) * 0.22 * (1 - ((a.far + b.far) / 2) * 0.7));
        line(ctx, a.sx, a.sy, b.sx, b.sy);
      }
    });
    for (const p of seen) {
      ctx.fillStyle = ink('muted', 0.15 + 0.6 * (1 - p.far));
      dot(ctx, p.sx, p.sy, Math.max(p.r, 0.5));
    }
  };
}

const CUBE: Point[] = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z): Point => [x * 0.75, y * 0.75, z * 0.75])));
const SOLIDS: Point[][] = [
  CUBE,
  [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]], // octahedron
  [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map(([x, y, z]): Point => [(x ?? 0) * 0.7, (y ?? 0) * 0.7, (z ?? 0) * 0.7]), // tetrahedron
];
/** Every pair of corners at the shortest distance is an edge. */
const edgesOf = (corners: readonly Point[]): [number, number][] => {
  const pairs = corners.flatMap((a, i) => corners.slice(i + 1).map((b, j) => ({ i, j: i + 1 + j, d: Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) })));
  const shortest = Math.min(...pairs.map((p) => p.d));
  return pairs.filter((p) => p.d < shortest * 1.05).map((p) => [p.i, p.j]);
};

/** Tumbling cubes, pyramids and diamonds in every colour of the theme. */
function shapes({ ctx, width, height, ink }: Stage): Draw {
  const solids = SOLIDS.map((corners) => ({ corners, edges: edgesOf(corners) }));
  const things = Array.from({ length: Math.max(9, Math.min(22, Math.round((width * height) / 70000))) }, (_, i) => ({
    ...(solids[i % solids.length] ?? { corners: CUBE, edges: [] }), colour: INKS[1 + (i % 5)] ?? 'accent',
    x: Math.random(), y: Math.random(), size: between(16, 54), speed: between(0.00018, 0.00055) * (i % 2 ? 1 : -1), drift: between(0.000006, 0.000016), from: between(0, 6),
  }));
  return (time) => {
    for (const t of things) {
      const depth = t.size / 54;
      const x = t.x * width + pointer.x * 26 * depth;
      const y = height * 1.15 - (((t.y + time * t.drift) % 1) * height * 1.3) + pointer.y * 18 * depth;
      const seen = t.corners.map((c) => {
        const [cx, cy, cz] = spin(c, t.from + time * t.speed, t.from + time * t.speed * 0.7);
        const scale = (t.size * 4) / (4 + cz);
        return [x + cx * scale, y + cy * scale] as const;
      });
      ctx.lineWidth = 1 + depth;
      ctx.strokeStyle = ink(t.colour, 0.18 + 0.34 * depth);
      for (const [i, j] of t.edges) {
        const [a, b] = [seen[i], seen[j]];
        if (a && b) line(ctx, a[0], a[1], b[0], b[1]);
      }
      ctx.fillStyle = ink(t.colour, 0.6);
      for (const [sx, sy] of seen) dot(ctx, sx, sy, 1.2 + depth);
    }
  };
}

/** A sea of dots that rolls towards you. */
function waves({ ctx, width, height, ink }: Stage): Draw {
  const columns = Math.max(18, Math.min(44, Math.round(width / 34)));
  const rows = 20;
  return (time) => {
    const t = time * 0.0007;
    for (let r = 0; r < rows; r += 1) {
      const near = (r + 1) / rows;
      for (let c = 0; c < columns; c += 1) {
        const across = c / (columns - 1) - 0.5;
        const swell = Math.sin(across * 9 + t + r * 0.35) + Math.cos(r * 0.6 - t * 1.3 + across * 4);
        const x = width / 2 + (across - pointer.x * 0.03) * width * (0.9 + near * 1.1);
        const y = height * (0.52 + near * near * 0.5) - swell * 18 * (0.4 + near) - pointer.y * 10;
        ctx.fillStyle = ink(swell > 0.9 ? 'teal' : swell < -0.9 ? 'warn' : 'accent', 0.14 + near * 0.6);
        dot(ctx, x, y, 0.8 + near * 2.6);
      }
    }
  };
}

/** Shaded balls floating up. */
function bubbles({ ctx, width, height, light, ink }: Stage): Draw {
  const balls = Array.from({ length: Math.max(10, Math.min(26, Math.round((width * height) / 60000))) }, (_, i) => ({ x: Math.random(), y: Math.random(), r: between(8, 42), speed: between(0.000012, 0.00003), sway: between(0, 6), colour: INKS[1 + (i % 5)] ?? 'accent' }));
  balls.sort((a, b) => a.r - b.r);
  return (time) => {
    for (const b of balls) {
      const near = b.r / 42;
      const x = b.x * width + Math.sin(time * 0.0004 + b.sway) * 22 + pointer.x * 30 * near;
      const y = height * 1.1 - (((b.y + time * b.speed) % 1) * height * 1.2) + pointer.y * 20 * near;
      const shade = ctx.createRadialGradient(x - b.r * 0.35, y - b.r * 0.4, b.r * 0.1, x, y, b.r);
      shade.addColorStop(0, `rgba(255,255,255,${light ? 0.9 : 0.6})`);
      shade.addColorStop(0.35, ink(b.colour, 0.42));
      shade.addColorStop(1, ink(b.colour, 0.1));
      ctx.fillStyle = shade;
      dot(ctx, x, y, b.r);
    }
  };
}

const SCENES: Readonly<Record<SceneName, (stage: Stage) => Draw>> = { stars, shapes, waves, bubbles };

/** Runs one scene on the canvas, in the colours of the current theme. Still when the person prefers no movement. */
export function runBackdrop(canvas: HTMLCanvasElement, name: SceneName): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => undefined;
  const css = getComputedStyle(document.documentElement);
  const inks = Object.fromEntries(INKS.map((n) => [n, css.getPropertyValue(`--${n}-rgb`).trim().split(/\s+/).join(',')])) as Record<InkName, string>;
  const ink = (n: InkName, alpha: number): string => `rgba(${inks[n]},${alpha.toFixed(3)})`;
  let draw: Draw = () => undefined;
  let raf = 0;
  let resizing = 0;

  const paint = (time: number) => {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    draw(time);
  };
  const fit = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const [width, height] = [window.innerWidth, window.innerHeight];
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw = SCENES[name]({ ctx, width, height, ink, light: document.documentElement.dataset['mode'] === 'light' });
    paint(performance.now());
  };
  const loop = (time: number) => {
    paint(time);
    raf = requestAnimationFrame(loop);
  };
  const start = () => {
    if (!raf && !prefersReducedMotion()) raf = requestAnimationFrame(loop);
  };
  const pause = () => {
    cancelAnimationFrame(raf);
    raf = 0;
  };
  const onResize = () => {
    cancelAnimationFrame(resizing);
    resizing = requestAnimationFrame(fit);
  };
  const onVisibility = () => (document.hidden ? pause() : start());
  window.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibility);
  fit();
  start();
  return () => {
    pause();
    cancelAnimationFrame(resizing);
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
