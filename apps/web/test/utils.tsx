import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { App } from '../src/App';
import { AuthProvider } from '../src/auth/AuthContext';

type Handler = (init: RequestInit | undefined, url: URL) => { status?: number; body?: unknown };
export type Routes = Record<string, Handler | { status?: number; body?: unknown }>;

/** Replaces fetch with a small router keyed by "METHOD /api/v1/path". Records every call. */
export function mockApi(routes: Routes) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const method = init?.method ?? 'GET';
    const key = `${method} ${url.pathname}`;
    calls.push({
      method,
      path: url.pathname + url.search,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    const route = routes[key];
    if (!route)
      return new Response(
        JSON.stringify({
          error: { code: 'not_found', message: `No mock for ${key}`, requestId: 't' },
        }),
        { status: 404 },
      );
    const result = typeof route === 'function' ? route(init, url) : route;
    const status = result.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(result.body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

export function renderApp(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const ALL = [
  'dashboard:read',
  'integrations:read',
  'syncs:read',
  'failures:read',
  'records:read',
  'system:read',
];
export const users = {
  viewer: {
    id: '00000000-0000-4000-8000-000000000003',
    email: 'viewer@uniconnect.test',
    displayName: 'Victor Viewer',
    role: 'viewer',
    permissions: ALL,
  },
  operator: {
    id: '00000000-0000-4000-8000-000000000002',
    email: 'operator@uniconnect.test',
    displayName: 'Olivia Operator',
    role: 'operator',
    permissions: [...ALL, 'syncs:run', 'failures:retry', 'integrations:check'],
  },
  admin: {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'admin@uniconnect.test',
    displayName: 'Alex Admin',
    role: 'admin',
    permissions: [
      ...ALL,
      'syncs:run',
      'failures:retry',
      'integrations:check',
      'integrations:manage',
      'failures:dismiss',
      'users:manage',
      'audit:read',
    ],
  },
};

export const run = (over: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  source: { key: 'sis', name: 'Student Information System' },
  status: 'partially_failed',
  trigger: 'manual',
  scopeSize: null,
  parentRunId: null,
  triggeredBy: 'operator@uniconnect.test',
  createdAt: '2026-10-26T10:00:00.000Z',
  startedAt: '2026-10-26T10:00:00.000Z',
  finishedAt: '2026-10-26T10:00:01.000Z',
  durationMs: 900,
  counts: { fetched: 121, created: 112, updated: 0, unchanged: 0, skipped: 3, failed: 6 },
  fetchRequests: 3,
  fetchRetries: 0,
  errorSummary: '6 record(s) failed. See the failure details for each record.',
  ...over,
});

export const integration = (over: Record<string, unknown> = {}) => ({
  key: 'sis',
  name: 'Student Information System',
  description: 'Students (simulated).',
  entityType: 'student',
  baseUrl: 'http://127.0.0.1:4101',
  enabled: true,
  settings: { timeoutMs: 5000, maxRetries: 3, retryBaseDelayMs: 500, pageSize: 50 },
  health: { status: 'healthy', checkedAt: '2026-10-26T10:00:00.000Z', latencyMs: 12, error: null },
  lastSuccessfulSyncAt: null,
  recordCount: 0,
  openFailures: 0,
  lastRun: null,
  activeRunId: null,
  updatedAt: '2026-10-26T10:00:00.000Z',
  ...over,
});
