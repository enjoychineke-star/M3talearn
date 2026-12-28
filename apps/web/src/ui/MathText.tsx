import { useLayoutEffect, useRef } from 'react';
import { inline, render } from '../lib/math';

/** Text with maths between dollar signs and **bold**. Builds elements, never HTML, so it is safe with any text. */
export function MathText({ children }: { children: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => ref.current?.replaceChildren(inline(children)), [children]);
  return <span ref={ref} />;
}

/** A formula on its own line. */
export function MathBlock({ tex, alt }: { tex: string; alt?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => ref.current?.replaceChildren(render(tex, alt === undefined ? { display: true } : { display: true, alt })), [tex, alt]);
  return <div className="blk-math" ref={ref} />;
}
