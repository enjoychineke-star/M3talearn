import { useEffect, useState } from 'react';

/** True just after the first paint, so bars and rings grow from zero. */
export function useGrown(): boolean {
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setGrown(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  return grown;
}
