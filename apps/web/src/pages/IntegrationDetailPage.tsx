import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import type { Integration, Page, SyncRun } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { RunsTable } from '../components/RunsTable';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KeyValue,
  Loading,
  Notice,
  PageHeader,
  StatusBadge,
} from '../components/ui';
import { formatDateTime, formatDuration, number } from '../lib/format';

type Settings = Integration['settings'] & { enabled: boolean };

function SettingsForm({ integration, editable }: { integration: Integration; editable: boolean }) {
  const queryClient = useQueryClient();
  const initial: Settings = { ...integration.settings, enabled: integration.enabled };
  const [form, setForm] = useState<Settings>(initial);
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const save = useMutation({
    mutationFn: () =>
      api<Integration>(`/integrations/${integration.key}`, { method: 'PATCH', body: form }),
    onSuccess: (data) => {
      queryClient.setQueryData(['integration', integration.key], data);
      void queryClient.invalidateQueries({ queryKey: ['integrations'] });
      setNotice({ tone: 'good', text: 'Settings saved.' });
    },
    onError: (err) => setNotice({ tone: 'bad', text: errorMessage(err) }),
  });
  const num = (
    key: keyof Integration['settings'],
    label: string,
    min: number,
    max: number,
    hint: string,
  ) => (
    <div className="field">
      <label htmlFor={`f-${key}`}>{label}</label>
      <input
        id={`f-${key}`}
        type="number"
        min={min}
        max={max}
        required
        disabled={!editable}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
        aria-describedby={`h-${key}`}
      />
      <small id={`h-${key}`} className="muted">
        {hint}
      </small>
    </div>
  );
  return (
    <form
      className="settings-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        setNotice(null);
        save.mutate();
      }}
    >
      {notice ? (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      ) : null}
      <div className="form-grid">
        {num('timeoutMs', 'Request timeout (ms)', 500, 60000, '500–60,000 ms per HTTP request')}
        {num('maxRetries', 'Max retries', 0, 10, 'Retries for transient errors (0–10)')}
        {num(
          'retryBaseDelayMs',
          'Backoff base delay (ms)',
          10,
          30000,
          'Doubles each attempt, with jitter',
        )}
        {num('pageSize', 'Page size', 1, 200, 'Records requested per page')}
      </div>
      <div className="field checkbox">
        <input
          id="f-enabled"
          type="checkbox"
          checked={form.enabled}
          disabled={!editable}
          onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
        />
        <label htmlFor="f-enabled">
          Integration enabled (disabled integrations cannot be synchronised)
        </label>
      </div>
      {editable ? (
        <div className="form-actions">
          <Button type="submit" variant="primary" busy={save.isPending} disabled={!dirty}>
            Save settings
          </Button>
          <Button onClick={() => setForm(initial)} disabled={!dirty || save.isPending}>
            Reset
          </Button>
        </div>
      ) : (
        <p className="muted small">Only administrators can change integration settings.</p>
      )}
    </form>
  );
}

export function IntegrationDetailPage() {
  const { key = '' } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirmSync, setConfirmSync] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'good' | 'bad' | 'info'; text: string } | null>(
    null,
  );

  const integration = useQuery({
    queryKey: ['integration', key],
    queryFn: () => api<Integration>(`/integrations/${key}`),
    refetchInterval: (query) => (query.state.data?.activeRunId ? 1500 : false),
  });
  const runs = useQuery({
    queryKey: ['runs', { source: key, page: 1 }],
    queryFn: () => api<Page<SyncRun>>('/sync-runs', { query: { source: key, pageSize: 10 } }),
    refetchInterval: integration.data?.activeRunId ? 1500 : false,
  });

  const startSync = useMutation({
    mutationFn: () => api<SyncRun>(`/integrations/${key}/sync`, { method: 'POST' }),
    onSuccess: (run) => {
      setConfirmSync(false);
      void queryClient.invalidateQueries();
      navigate(`/runs/${run.id}`);
    },
    onError: (err) => {
      setConfirmSync(false);
      setNotice({ tone: 'bad', text: errorMessage(err) });
    },
  });
  const healthCheck = useMutation({
    mutationFn: () => api<Integration>(`/integrations/${key}/health-check`, { method: 'POST' }),
    onSuccess: (data) => {
      queryClient.setQueryData(['integration', key], data);
      setNotice({
        tone: data.health.status === 'down' ? 'bad' : 'good',
        text: `Health check: ${data.health.status}${data.health.error ? ` (${data.health.error})` : ''}.`,
      });
    },
    onError: (err) => setNotice({ tone: 'bad', text: errorMessage(err) }),
  });

  if (integration.isPending) return <Loading />;
  if (integration.isError)
    return <ErrorState error={integration.error} onRetry={() => integration.refetch()} />;
  const i = integration.data;

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link to="/integrations">Integrations</Link> / {i.name}
      </nav>
      <PageHeader
        title={i.name}
        description={i.description}
        actions={
          <>
            {can('integrations:check') ? (
              <Button onClick={() => healthCheck.mutate()} busy={healthCheck.isPending}>
                Check health
              </Button>
            ) : null}
            {can('syncs:run') ? (
              <Button
                variant="primary"
                onClick={() => setConfirmSync(true)}
                disabled={!!i.activeRunId || !i.enabled}
                title={
                  !i.enabled
                    ? 'Enable the integration first'
                    : i.activeRunId
                      ? 'A sync is already running'
                      : undefined
                }
              >
                {i.activeRunId ? 'Sync running…' : 'Sync now'}
              </Button>
            ) : null}
          </>
        }
      />
      {notice ? (
        <Notice tone={notice.tone} onClose={() => setNotice(null)}>
          {notice.text}
        </Notice>
      ) : null}
      {i.activeRunId ? (
        <Notice tone="info">
          A synchronisation is in progress.{' '}
          <Link to={`/runs/${i.activeRunId}`}>Follow it live</Link>.
        </Notice>
      ) : null}

      <div className="grid-2">
        <section className="panel" aria-labelledby="status-h">
          <h2 id="status-h">Status</h2>
          <KeyValue
            items={[
              ['Health', <StatusBadge key="h" value={i.health.status} />],
              ['Last health check', formatDateTime(i.health.checkedAt)],
              ['Latency', i.health.latencyMs === null ? '—' : formatDuration(i.health.latencyMs)],
              ['Health error', i.health.error ?? '—'],
              ['Endpoint', <code key="u">{i.baseUrl}</code>],
              ['Records stored', number.format(i.recordCount)],
              [
                'Open failures',
                i.openFailures ? (
                  <Link key="f" to={`/failures?source=${i.key}`}>
                    {i.openFailures}
                  </Link>
                ) : (
                  '0'
                ),
              ],
              ['Last full sync', formatDateTime(i.lastSuccessfulSyncAt)],
            ]}
          />
        </section>
        <section className="panel" aria-labelledby="settings-h">
          <h2 id="settings-h">Integration settings</h2>
          <SettingsForm key={i.updatedAt} integration={i} editable={can('integrations:manage')} />
        </section>
      </div>

      <section className="panel" aria-labelledby="runs-h">
        <div className="panel-header">
          <h2 id="runs-h">Recent runs</h2>
          <Link to={`/runs?source=${i.key}`}>All runs for this source</Link>
        </div>
        {runs.isPending ? (
          <Loading />
        ) : runs.isError ? (
          <ErrorState error={runs.error} />
        ) : runs.data.data.length ? (
          <RunsTable runs={runs.data.data} showSource={false} />
        ) : (
          <EmptyState title="Never synchronised">Use “Sync now” to import records.</EmptyState>
        )}
      </section>

      <ConfirmDialog
        open={confirmSync}
        title={`Synchronise ${i.name}?`}
        confirmLabel="Start sync"
        busy={startSync.isPending}
        onConfirm={() => startSync.mutate()}
        onCancel={() => setConfirmSync(false)}
      >
        <p>
          UniConnect will read every record from {i.name}, validate it and create or update local
          records. Unchanged records are left as they are. You can follow the run live.
        </p>
      </ConfirmDialog>
    </>
  );
}
