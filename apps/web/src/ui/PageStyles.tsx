import { useLayoutEffect, useState, type ReactNode } from 'react';

/**
 * Loads a page's own style sheets while it is on screen and takes them away afterwards. The original pages were
 * separate documents and reuse class names (.card, .chip, .empty) with different looks, so only one page's styles
 * may apply at a time. Nothing is drawn until they have arrived, so a page never flashes unstyled.
 */
export function PageStyles({ sheets, children }: { sheets: readonly string[]; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const key = sheets.join('|');
  useLayoutEffect(() => {
    let waiting = 0;
    let live = true;
    const links = key.split('|').map((href) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      waiting += 1;
      // A sheet that fails to load must not leave a blank page.
      link.onload = link.onerror = () => {
        waiting -= 1;
        if (waiting === 0 && live) setReady(true);
      };
      document.head.append(link);
      return link;
    });
    return () => {
      live = false;
      setReady(false);
      for (const link of links) link.remove();
    };
  }, [key]);
  return ready ? children : null;
}

/** Downloads style sheets into the browser's cache without applying them. */
export function fetchEarly(sheets: readonly string[]): void {
  for (const href of sheets) {
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.as = 'style';
    link.href = href;
    document.head.append(link);
  }
}
