import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { tabStore } from './store';
import { api, ApiError, messageOf, whenSignedOut } from './api';
import type { User } from './types';

type State = { status: 'loading' } | { status: 'out' } | { status: 'error'; message: string } | { status: 'in'; user: User };

interface Session {
  readonly state: State;
  signedIn(user: User): void;
  signOut(): Promise<void>;
  reload(): Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

/** Knows who is signed in. The server decides; the browser only remembers its answer. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  const reload = useCallback(async () => {
    try {
      const user = await api<User>('GET', '/me');
      setState({ status: 'in', user });
    } catch (error) {
      setState(error instanceof ApiError && error.status === 401 ? { status: 'out' } : { status: 'error', message: messageOf(error) });
    }
  }, []);

  useEffect(() => {
    whenSignedOut(() => setState({ status: 'out' }));
    void reload();
  }, [reload]);

  const session = useMemo<Session>(
    () => ({
      state,
      reload,
      signedIn: (user) => setState({ status: 'in', user }),
      signOut: async () => {
        await api('POST', '/auth/logout');
        tabStore.clear(); // unsaved notes and tutor chats must not be left on a shared computer
        setState({ status: 'out' });
      },
    }),
    [state, reload],
  );
  return <SessionContext value={session}>{children}</SessionContext>;
}

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error('useSession needs a SessionProvider');
  return session;
}

/** The signed-in person. Only for pages inside the signed-in part of the app. */
export function useUser(): User {
  const { state } = useSession();
  if (state.status !== 'in') throw new Error('useUser needs someone signed in');
  return state.user;
}
