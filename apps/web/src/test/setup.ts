import { configure } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// The few browser features jsdom lacks.
vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext;
// Style sheets never arrive in jsdom; say they did, so pages draw.
const append = document.head.append.bind(document.head);
document.head.append = (...nodes) => {
  append(...nodes);
  for (const n of nodes) if (n instanceof HTMLLinkElement) queueMicrotask(() => n.onload?.(new Event('load')));
};
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

// The first page of a file can take over a second to appear on a slow computer. Waiting longer costs nothing when it is quick.
configure({ asyncUtilTimeout: 5000 });
