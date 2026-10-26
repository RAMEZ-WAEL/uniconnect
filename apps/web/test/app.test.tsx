import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { integration, mockApi, renderApp, run, users } from './utils';

afterEach(() => vi.unstubAllGlobals());

const emptyPage = { data: [], pagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 } };
const summary = {
  students: { total: 112, byStatus: [{ value: 'enrolled', count: 112 }] },
  staff: { total: 43, byStatus: [{ value: 'active', count: 43 }] },
  integrations: [
    {
      key: 'sis',
      name: 'Student Information System',
      enabled: true,
      healthStatus: 'healthy',
      healthCheckedAt: null,
      lastSuccessfulSyncAt: '2026-10-26T10:00:00.000Z',
      openFailures: 6,
    },
  ],
  openFailures: 6,
  runsLast7Days: Array.from({ length: 7 }, (_, i) => ({
    day: `2026-10-${20 + i}`,
    succeeded: 0,
    partiallyFailed: i === 6 ? 1 : 0,
    failed: 0,
  })),
  recentRuns: [run()],
};

describe('login', () => {
  it('shows the server message on invalid credentials and stays on the form', async () => {
    mockApi({
      'GET /api/v1/auth/me': {
        status: 401,
        body: {
          error: { code: 'unauthorized', message: 'Authentication required', requestId: 'r' },
        },
      },
      'POST /api/v1/auth/login': {
        status: 401,
        body: {
          error: {
            code: 'invalid_credentials',
            message: 'Email or password is incorrect',
            requestId: 'r',
          },
        },
      },
    });
    renderApp('/');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'admin@uniconnect.test');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect');
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('signs in and lands on the dashboard with live figures', async () => {
    const calls = mockApi({
      'GET /api/v1/auth/me': {
        status: 401,
        body: { error: { code: 'unauthorized', message: 'x', requestId: 'r' } },
      },
      'POST /api/v1/auth/login': { body: users.viewer },
      'GET /api/v1/dashboard/summary': { body: summary },
    });
    renderApp('/');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'viewer@uniconnect.test');
    await user.type(screen.getByLabelText('Password'), 'correct-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    const students = screen
      .getByText('Students', { selector: '.stat-label' })
      .closest('.stat') as HTMLElement;
    expect(within(students).getByText('112')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      email: 'viewer@uniconnect.test',
      password: 'correct-password',
    });
  });
});

describe('role-aware UI (the API enforces the same rules)', () => {
  it('hides admin navigation and blocks admin pages for viewers', async () => {
    mockApi({ 'GET /api/v1/auth/me': { body: users.viewer } });
    renderApp('/users');
    expect(await screen.findByText('You do not have access to this page')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).queryByText('Users & roles')).not.toBeInTheDocument();
    expect(within(nav).getByText('Students')).toBeInTheDocument();
  });

  it('does not offer sync or settings changes to viewers', async () => {
    mockApi({
      'GET /api/v1/auth/me': { body: users.viewer },
      'GET /api/v1/integrations/sis': { body: integration() },
      'GET /api/v1/sync-runs': { body: emptyPage },
    });
    renderApp('/integrations/sis');
    expect(
      await screen.findByRole('heading', { name: 'Student Information System' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync now' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Max retries')).toBeDisabled();
  });

  it('asks for confirmation before an operator starts a sync, then opens the run', async () => {
    const calls = mockApi({
      'GET /api/v1/auth/me': { body: users.operator },
      'GET /api/v1/integrations/sis': { body: integration() },
      'GET /api/v1/sync-runs': { body: emptyPage },
      'POST /api/v1/integrations/sis/sync': { status: 202, body: run({ status: 'queued' }) },
      'GET /api/v1/sync-runs/11111111-1111-4111-8111-111111111111': { body: run() },
      'GET /api/v1/sync-runs/11111111-1111-4111-8111-111111111111/items': { body: emptyPage },
    });
    renderApp('/integrations/sis');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false); // nothing happens before confirming
    await user.click(screen.getByRole('button', { name: 'Start sync' }));
    expect(await screen.findByText(/6 record\(s\) failed/)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual([
      '/api/v1/integrations/sis/sync',
    ]);
  });

  it('shows a conflict from the API instead of failing silently', async () => {
    mockApi({
      'GET /api/v1/auth/me': { body: users.operator },
      'GET /api/v1/integrations/sis': { body: integration() },
      'GET /api/v1/sync-runs': { body: emptyPage },
      'POST /api/v1/integrations/sis/sync': {
        status: 409,
        body: {
          error: {
            code: 'sync_in_progress',
            message: 'A synchronisation for Student Information System is already running',
            requestId: 'r',
          },
        },
      },
    });
    renderApp('/integrations/sis');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sync now' }));
    await user.click(screen.getByRole('button', { name: 'Start sync' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already running');
  });
});

describe('run detail', () => {
  it('reports partial failure honestly and offers retry only to permitted roles', async () => {
    mockApi({
      'GET /api/v1/auth/me': { body: users.viewer },
      'GET /api/v1/sync-runs/11111111-1111-4111-8111-111111111111': { body: run() },
      'GET /api/v1/sync-runs/11111111-1111-4111-8111-111111111111/items': {
        body: {
          data: [
            {
              id: 1,
              externalId: 'SIS-000007',
              outcome: 'failed',
              recordId: null,
              reasonCode: 'validation_failed',
              message: 'email: Email is required',
              details: null,
              createdAt: '2026-10-26T10:00:00.000Z',
            },
          ],
          pagination: { page: 1, pageSize: 25, total: 1, totalPages: 1 },
        },
      },
    });
    renderApp('/runs/11111111-1111-4111-8111-111111111111');
    expect(await screen.findByText('email: Email is required')).toBeInTheDocument();
    expect(screen.getAllByText('Partially failed').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Retry failed records' })).not.toBeInTheDocument();
  });
});

describe('error and empty states', () => {
  it('shows a retryable error when the API is unreachable', async () => {
    mockApi({
      'GET /api/v1/auth/me': { body: users.viewer },
      'GET /api/v1/dashboard/summary': {
        status: 500,
        body: {
          error: {
            code: 'internal_error',
            message: 'An unexpected error occurred',
            requestId: 'r',
          },
        },
      },
    });
    renderApp('/');
    expect(await screen.findByText('Could not load this data.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('explains what to do when no students have been synchronised', async () => {
    mockApi({
      'GET /api/v1/auth/me': { body: users.viewer },
      'GET /api/v1/students': { body: emptyPage },
      'GET /api/v1/students/facets': { body: { programs: [], statuses: [] } },
    });
    renderApp('/students');
    expect(await screen.findByText('No students yet')).toBeInTheDocument();
    expect(screen.getByText(/Run a sync of the Student Information System/)).toBeInTheDocument();
  });

  it('sends search text to the API after typing (debounced)', async () => {
    const calls = mockApi({
      'GET /api/v1/auth/me': { body: users.viewer },
      'GET /api/v1/students': { body: emptyPage },
      'GET /api/v1/students/facets': { body: { programs: [], statuses: [] } },
    });
    renderApp('/students');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Search'), 'leila');
    await waitFor(() => expect(calls.some((c) => c.path.includes('q=leila'))).toBe(true));
  });
});
