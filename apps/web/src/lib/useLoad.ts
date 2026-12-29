import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, BROKEN } from './api';

/** Reads one address, again whenever it changes or `reload` is called. Only the newest answer is kept. */
export function useLoad<T>(path: string) {
  const [state, setState] = useState<{ path: string; version: number; data?: T; error?: ApiError }>({ path, version: 0 });
  const newest = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++newest.current;
    try {
      const data = await api<T>('GET', path);
      if (mine === newest.current) setState({ path, version: mine, data });
    } catch (error) {
      if (mine === newest.current) setState({ path, version: mine, error: error instanceof ApiError ? error : new ApiError('internal', BROKEN) });
    }
  }, [path]);
  useEffect(() => {
    void reload();
    return () => {
      newest.current += 1;
    };
  }, [reload]);
  const current = state.path === path ? state : { version: 0, data: undefined, error: undefined };
  /** `version` changes with every answer, so a page can start afresh with new data. */
  return { data: current.data, error: current.error, version: current.version, reload };
}
