/** Browser storage that never throws: private windows and full disks just forget. */
const make = (storage: () => Storage) => ({
  get(key: string): string | null {
    try {
      return storage().getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null): void {
    try {
      if (value === null) storage().removeItem(key);
      else storage().setItem(key, value);
    } catch {
      /* it is only a convenience */
    }
  },
  clear(): void {
    try {
      storage().clear();
    } catch {
      /* nothing was kept */
    }
  },
});

export const localStore = make(() => window.localStorage);
export const tabStore = make(() => window.sessionStorage);
