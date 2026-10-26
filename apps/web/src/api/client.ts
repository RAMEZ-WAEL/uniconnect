/** Error carrying the API's error envelope: `{ error: { code, message, details?, requestId } }`. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

export function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

let onUnauthorized: (() => void) | undefined;
/** Registered by the auth provider so an expired session sends the user back to the login page. */
export function setUnauthorizedHandler(handler: () => void) {
  onUnauthorized = handler;
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; query?: Query } = {},
): Promise<T> {
  const response = await fetch(withQuery(`/api/v1${path}`, init.query), {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers:
      init.body === undefined
        ? { accept: 'application/json' }
        : { accept: 'application/json', 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (response.status === 204) return undefined as T;
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // non-JSON body (e.g. proxy error page)
  }
  if (!response.ok) {
    const err = (
      payload as {
        error?: { code?: string; message?: string; details?: unknown; requestId?: string };
      } | null
    )?.error;
    if (response.status === 401 && path !== '/auth/login' && path !== '/auth/me')
      onUnauthorized?.();
    throw new ApiError(
      response.status,
      err?.code ?? 'http_error',
      err?.message ??
        (response.status >= 500
          ? 'The server could not complete the request'
          : `Request failed (HTTP ${response.status})`),
      err?.details,
      err?.requestId,
    );
  }
  return payload as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    const details = Array.isArray(error.details)
      ? (error.details as { path?: string; message?: string }[])
          .map((d) => (d.path ? `${d.path}: ${d.message}` : d.message))
          .join('; ')
      : '';
    return details ? `${error.message} (${details})` : error.message;
  }
  if (error instanceof TypeError) return 'Cannot reach the UniConnect API. Is the server running?';
  return 'Something went wrong';
}
