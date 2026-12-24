import type { FetchStats } from './types.js';

export type SourceErrorKind = 'transient' | 'permanent' | 'not_found';

/** Error raised by source-system calls. `kind` decides whether a retry can help. */
export class SourceError extends Error {
  constructor(
    readonly kind: SourceErrorKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'SourceError';
  }
}

export interface RetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs?: number;
}

export type Sleep = (ms: number) => Promise<void>;
export const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Exponential backoff with "equal jitter": half fixed, half random. */
export function backoffDelay(attempt: number, policy: RetryPolicy, random = Math.random): number {
  const cap = policy.maxDelayMs ?? 10_000;
  const exp = Math.min(cap, policy.baseDelayMs * 2 ** (attempt - 1));
  return Math.round(exp / 2 + random() * (exp / 2));
}

export function classifyStatus(status: number): SourceErrorKind {
  if (status === 404) return 'not_found';
  if (status === 408 || status === 429 || status >= 500) return 'transient';
  return 'permanent';
}

/**
 * Runs `operation` and retries transient failures up to `maxRetries` times with backoff.
 * Permanent and not-found errors are thrown immediately. There is no unbounded loop.
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  policy: RetryPolicy,
  stats: FetchStats,
  sleep: Sleep = realSleep,
  onRetry?: (attempt: number, error: SourceError, delayMs: number) => void,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    stats.requests += 1;
    try {
      return await operation();
    } catch (error) {
      const err =
        error instanceof SourceError ? error : new SourceError('transient', String(error));
      if (err.kind !== 'transient' || attempt > policy.maxRetries) throw err;
      const delay = backoffDelay(attempt, policy);
      stats.retries += 1;
      onRetry?.(attempt, err, delay);
      await sleep(delay);
    }
  }
}

export interface JsonRequest {
  url: string;
  headers: Record<string, string>;
  timeoutMs: number;
}

/** One HTTP GET returning parsed JSON. Maps every failure to a classified SourceError. */
export async function getJson(req: JsonRequest): Promise<unknown> {
  // The body is read inside the same `try`: a connection that drops half way through it is as
  // temporary as one that never opened, and must be retried rather than reported as bad JSON.
  let response: Response;
  let body = '';
  try {
    response = await fetch(req.url, {
      headers: { accept: 'application/json', ...req.headers },
      signal: AbortSignal.timeout(req.timeoutMs),
      redirect: 'error',
    });
    if (response.ok) body = await response.text();
  } catch (error) {
    const name = (error as Error).name;
    const reason =
      name === 'TimeoutError' ? `timed out after ${req.timeoutMs} ms` : 'connection failed';
    throw new SourceError('transient', `Request to source ${reason}`);
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new SourceError(
      classifyStatus(response.status),
      `Source responded with HTTP ${response.status}`,
      response.status,
    );
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new SourceError(
      'permanent',
      'Source returned a response that is not valid JSON',
      response.status,
    );
  }
}
