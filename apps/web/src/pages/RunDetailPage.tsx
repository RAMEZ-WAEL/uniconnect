import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorMessage } from '../api/client';
import type { Page, RunItem, SyncRun } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KeyValue,
  Loading,
  Notice,
  PageHeader,
  Pagination,
  RefreshError,
  RunLink,
  Select,
  StatusBadge,
} from '../components/ui';
import { formatDateTime, formatDuration, humanize, number } from '../lib/format';
import { useListParams, usePageFallback } from '../lib/useListParams';

const ACTIVE = new Set(['queued', 'running']);

/** A retry leads from one run to the next. Each run starts with a page of its own. */
export function RunDetailPage() {
  const { id = '' } = useParams();
  return <RunDetail key={id} id={id} />;
}

function RunDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { values, page, set, setPage } = useListParams(['outcome'] as const);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const run = useQuery({
    queryKey: ['run', id],
    queryFn: () => api<SyncRun>(`/sync-runs/${id}`),
    refetchInterval: (query) =>
      query.state.data && ACTIVE.has(query.state.data.status) ? 1000 : false,
  });
  const active = !!run.data && ACTIVE.has(run.data.status);
  const items = useQuery({
    // The run status is part of the key so the list reloads once more when the run finishes.
    queryKey: ['run-items', id, values.outcome, page, run.data?.status],
    queryFn: () =>
      api<Page<RunItem>>(`/sync-runs/${id}/items`, {
        query: { outcome: values.outcome, page, pageSize: 25 },
      }),
    refetchInterval: active ? 1500 : false,
    placeholderData: (prev) => prev,
    enabled: !!run.data,
  });
  usePageFallback(items.data?.pagination, page, setPage);
  const retry = useMutation({
    mutationFn: () => api<SyncRun>(`/sync-runs/${id}/retry-failures`, { method: 'POST' }),
    onSuccess: (next) => {
      setConfirm(false);
      void queryClient.invalidateQueries();
      navigate(`/runs/${next.id}`);
    },
    onError: (err) => {
      setConfirm(false);
      setNotice(errorMessage(err));
    },
  });

  if (run.isPending) return <Loading />;
  if (run.isLoadingError) return <ErrorState error={run.error} onRetry={() => run.refetch()} />;
  const r = run.data;
  const counts: [string, number, string][] = [
    ['Fetched', r.counts.fetched, ''],
    ['Created', r.counts.created, 'created'],
    ['Updated', r.counts.updated, 'updated'],
    ['Unchanged', r.counts.unchanged, ''],
    ['Skipped', r.counts.skipped, 'skipped'],
    ['Failed', r.counts.failed, 'failed'],
  ];

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link to="/runs">Sync history</Link> / Run {r.id.slice(0, 8)}
      </nav>
      <PageHeader
        title={`${r.source.name} · ${r.trigger === 'retry' ? 'retry run' : 'full sync'}`}
        description={<span className="mono">{r.id}</span>}
        actions={
          can('failures:retry') && !active && r.counts.failed > 0 ? (
            <Button variant="primary" onClick={() => setConfirm(true)}>
              Retry failed records
            </Button>
          ) : null
        }
      />
      <RefreshError query={run} />
      {notice ? (
        <Notice tone="bad" onClose={() => setNotice(null)}>
          {notice}
        </Notice>
      ) : null}
      <div className={`run-banner run-${r.status}`} role="status" aria-live="polite">
        <StatusBadge value={r.status} />
        <span>
          {active
            ? `In progress: ${number.format(r.counts.fetched)} record(s) processed so far…`
            : (r.errorSummary ?? 'All records were processed successfully.')}
        </span>
      </div>

      <section className="counts" aria-label="Run counters">
        {counts.map(([label, value, outcome]) => (
          <button
            key={label}
            type="button"
            className={`count ${values.outcome === outcome && outcome ? 'selected' : ''}`}
            onClick={() => outcome && set({ outcome: values.outcome === outcome ? '' : outcome })}
            disabled={!outcome}
            aria-pressed={outcome ? values.outcome === outcome : undefined}
          >
            <span className="count-value">{number.format(value)}</span>
            <span className="count-label">{label}</span>
          </button>
        ))}
      </section>

      <div className="grid-2">
        <section className="panel" aria-labelledby="timing-h">
          <h2 id="timing-h">Execution</h2>
          <KeyValue
            items={[
              ['Queued', formatDateTime(r.createdAt)],
              ['Started', formatDateTime(r.startedAt)],
              ['Finished', formatDateTime(r.finishedAt)],
              ['Duration', formatDuration(r.durationMs)],
              ['HTTP requests to source', number.format(r.fetchRequests)],
              ['Retries after transient errors', number.format(r.fetchRetries)],
            ]}
          />
        </section>
        <section className="panel" aria-labelledby="origin-h">
          <h2 id="origin-h">Origin</h2>
          <KeyValue
            items={[
              [
                'Source',
                <Link key="s" to={`/integrations/${r.source.key}`}>
                  {r.source.name}
                </Link>,
              ],
              [
                'Trigger',
                r.trigger === 'retry'
                  ? `Retry of ${r.scopeSize ?? 0} record(s)`
                  : 'Manual full sync',
              ],
              ['Started by', r.triggeredBy ?? 'System'],
              ['Retry of run', r.parentRunId ? <RunLink key="p" id={r.parentRunId} /> : '—'],
            ]}
          />
        </section>
      </div>

      <section className="panel" aria-labelledby="items-h">
        <div className="panel-header">
          <h2 id="items-h">Record results</h2>
          <Select
            label="Outcome"
            value={values.outcome}
            onChange={(v) => set({ outcome: v })}
            options={[
              { value: '', label: 'All changes' },
              { value: 'created', label: 'Created' },
              { value: 'updated', label: 'Updated' },
              { value: 'skipped', label: 'Skipped' },
              { value: 'failed', label: 'Failed' },
            ]}
          />
        </div>
        <p className="muted small">Unchanged records are counted above but not listed.</p>
        {items.isPending ? (
          <Loading />
        ) : items.isLoadingError ? (
          <ErrorState error={items.error} onRetry={() => items.refetch()} />
        ) : items.data.data.length === 0 ? (
          <EmptyState title={active ? 'Waiting for results…' : 'No records with this outcome'} />
        ) : (
          <>
            <div className="table-wrap stack">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Source record</th>
                    <th scope="col">Outcome</th>
                    <th scope="col">Reason</th>
                    <th scope="col">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {items.data.data.map((it) => (
                    <tr key={it.id}>
                      <td data-label="Source record" className="mono">
                        {it.externalId}
                      </td>
                      <td data-label="Outcome">
                        <StatusBadge value={it.outcome} />
                      </td>
                      <td data-label="Reason">{it.reasonCode ? humanize(it.reasonCode) : '—'}</td>
                      <td data-label="Message">
                        {it.message ?? '—'}
                        {it.outcome === 'failed' ? (
                          <Link
                            className="small block"
                            to={`/failures?q=${encodeURIComponent(it.externalId)}&status=all`}
                          >
                            Inspect failure
                          </Link>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination {...items.data.pagination} onPage={setPage} label="records" />
          </>
        )}
      </section>

      <ConfirmDialog
        open={confirm}
        title="Retry failed records?"
        confirmLabel="Start retry run"
        busy={retry.isPending}
        onConfirm={() => retry.mutate()}
        onCancel={() => setConfirm(false)}
      >
        <p>
          UniConnect will re-fetch each record from this run that is still failing and process it
          again. Records that are still invalid stay in the failure list.
        </p>
      </ConfirmDialog>
    </>
  );
}
