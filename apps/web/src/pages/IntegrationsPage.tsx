import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api/client';
import type { Integration } from '../api/types';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  RefreshError,
  StatusBadge,
} from '../components/ui';
import { formatDuration, humanize, number, timeAgo } from '../lib/format';

export function IntegrationsPage() {
  const q = useQuery({
    queryKey: ['integrations'],
    queryFn: () => api<{ data: Integration[] }>('/integrations'),
    refetchInterval: (query) => (query.state.data?.data.some((i) => i.activeRunId) ? 2000 : 15_000),
  });
  if (q.isPending) return <Loading />;
  if (q.isLoadingError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  return (
    <>
      <PageHeader
        title="Integrations"
        description="Independent university systems that UniConnect pulls data from."
      />
      <RefreshError query={q} />
      {q.data.data.length === 0 ? (
        <EmptyState title="No integrations configured">
          Run <code>npm run db:seed</code> to register the demo source systems.
        </EmptyState>
      ) : (
        <div className="cards">
          {q.data.data.map((i) => (
            <article key={i.key} className="card">
              <header className="card-header">
                <h2>
                  <Link to={`/integrations/${i.key}`}>{i.name}</Link>
                </h2>
                <StatusBadge value={i.health.status} />
              </header>
              <p className="muted">{i.description}</p>
              <dl className="mini-stats">
                <div>
                  <dt>{humanize(i.entityType)} records</dt>
                  <dd>{number.format(i.recordCount)}</dd>
                </div>
                <div>
                  <dt>Open failures</dt>
                  <dd className={i.openFailures ? 'text-bad' : ''}>{i.openFailures}</dd>
                </div>
                <div>
                  <dt>Last full sync</dt>
                  <dd>{timeAgo(i.lastSuccessfulSyncAt)}</dd>
                </div>
                <div>
                  <dt>Latency</dt>
                  <dd>{i.health.latencyMs === null ? '—' : formatDuration(i.health.latencyMs)}</dd>
                </div>
              </dl>
              <footer className="card-footer">
                {i.activeRunId ? (
                  <StatusBadge value="running" label="Sync in progress" />
                ) : i.lastRun ? (
                  <span>
                    Last run: <StatusBadge value={i.lastRun.status} />
                  </span>
                ) : (
                  <span className="muted">Never synchronised</span>
                )}
                {!i.enabled ? <StatusBadge value="dismissed" label="Disabled" /> : null}
                <Link to={`/integrations/${i.key}`} className="btn btn-secondary">
                  Open
                </Link>
              </footer>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
