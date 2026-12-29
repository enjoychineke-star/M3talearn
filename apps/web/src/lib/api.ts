/** The one way the website talks to the API. */

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
    readonly fields: Readonly<Record<string, string>> = {},
    readonly retryAfterSec = 0,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const OFFLINE = "We couldn't reach M3taLearn. Check your connection and try again.";
export const BROKEN = 'Something went wrong on our side. Try again in a moment.';

const TIMEOUT_MS = 15_000;
let onSignedOut: () => void = () => undefined;
/** Called when the server says the session is over, so the app can go back to sign-in. */
export const whenSignedOut = (run: () => void): void => {
  onSignedOut = run;
};

let onPlanNeeded: () => void = () => undefined;
/** Called when something needs a plan this student does not have. Returns a way to stop listening. */
export const whenPlanNeeded = (run: () => void): (() => void) => {
  onPlanNeeded = run;
  return () => {
    if (onPlanNeeded === run) onPlanNeeded = () => undefined;
  };
};

/** Turns an error response into an ApiError, and reports an ended session. */
export async function readError(response: Response): Promise<ApiError> {
  let error: { code?: unknown; message?: unknown; fields?: unknown } = {};
  try {
    error = ((await response.json()) as { error?: typeof error }).error ?? {};
  } catch {
    /* not JSON: a proxy or a crash answered */
  }
  const code = typeof error.code === 'string' ? error.code : 'internal';
  if (response.status === 401 && code === 'unauthorized') onSignedOut();
  if (code === 'plan_required') onPlanNeeded();
  return new ApiError(
    code,
    typeof error.message === 'string' ? error.message : BROKEN,
    response.status,
    typeof error.fields === 'object' && error.fields !== null ? (error.fields as Record<string, string>) : {},
    Number(response.headers.get('Retry-After')) || 0,
  );
}

export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, timeoutMs = TIMEOUT_MS): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { Accept: 'application/json', ...(method === 'GET' ? {} : { 'Content-Type': 'application/json' }) },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ApiError('network', OFFLINE);
  }
  if (!response.ok) throw await readError(response);
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError('internal', BROKEN, response.status);
  }
}

export const messageOf = (error: unknown): string => (error instanceof ApiError ? error.message : BROKEN);

/** The student's time zone, so "today" is their today. */
export const tzQuery = `?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`;
