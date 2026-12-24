import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api/client';
import type { DashboardSummary } from '../api/types';
import { RunsTable } from '../components/RunsTable';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  RefreshError,
  StatusBadge,
} from '../components/ui';
import { formatDate, humanize, number, timeAgo } from '../lib/format';

function Breakdown({ items }: { items: { value: string; count: number }[] }) {
  if (items.length === 0) return <span className="muted">No records yet</span>;
  return (
    <ul className="breakdown">
      {items.map((i) => (
        <li key={i.value}>
          <span>{humanize(i.value)}</span>
          <span className="num">{number.format(i.count)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Stacked bars of real run outcomes per day; the table below the chart carries the same numbers. */
function RunsChart({ days }: { days: DashboardSummary['runsLast7Days'] }) {
  const max = Math.max(1, ...days.map((d) => d.succeeded + d.partiallyFailed + d.failed));
  const total = days.reduce((n, d) => n + d.succeeded + d.partiallyFailed + d.failed, 0);
  return (
    <figure className="chart">
      <div className="bars" aria-hidden="true">
        {days.map((d) => {
          const h = (n: number) => `${(n / max) * 100}%`;
          return (
            <div
              className="bar-col"
              key={d.day}
              title={`${d.day}: ${d.succeeded} succeeded, ${d.partiallyFailed} partially failed, ${d.failed} failed`}
            >
              <div className="bar-stack">
                <span className="seg seg-bad" style={{ height: h(d.failed) }} />
                <span className="seg seg-warn" style={{ height: h(d.partiallyFailed) }} />
                <span className="seg seg-good" style={{ height: h(d.succeeded) }} />
              </div>
              <span className="bar-label">{formatDate(d.day).replace(/,? \d{4}$/, '')}</span>
            </div>
          );
        })}
      </div>
      <figcaption>
        <span className="legend">
          <i className="seg-good" />
          Succeeded
        </span>
        <span className="legend">
          <i className="seg-warn" />
          Partially failed
        </span>
        <span className="legend">
          <i className="seg-bad" />
          Failed
        </span>
        <span className="muted">{total} run(s) in the last 7 days</span>
      </figcaption>
      {/* The wrapper is what gets hidden: a table ignores the 1 px size and would widen the page. */}
      <div className="sr-only">
        <table>
          <caption>Synchronisation runs per day</caption>
          <thead>
            <tr>
              <th>Day</th>
              <th>Succeeded</th>
              <th>Partially failed</th>
              <th>Failed</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day}>
                <td>{d.day}</td>
                <td>{d.succeeded}</td>
                <td>{d.partiallyFailed}</td>
                <td>{d.failed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

export function DashboardPage() {
  const summary = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<DashboardSummary>('/dashboard/summary'),
    refetchInterval: 15_000,
  });
  if (summary.isPending) return <Loading />;
  if (summary.isLoadingError)
    return <ErrorState error={summary.error} onRetry={() => summary.refetch()} />;
  const s = summary.data;
  const neverSynced =
    s.integrations.every((i) => !i.lastSuccessfulSyncAt) && s.recentRuns.length === 0;

  return (
    <>
      <PageHeader title="Dashboard" description="Live figures from the integration database." />
      <RefreshError query={summary} />
      {neverSynced ? (
        <div className="callout">
          <strong>No data has been synchronised yet.</strong> Open{' '}
          <Link to="/integrations">Integrations</Link> and run a sync for each source system.
        </div>
      ) : null}
      <section className="stats" aria-label="Key figures">
        <div className="stat">
          <span className="stat-label">Students</span>
          <span className="stat-value">{number.format(s.students.total)}</span>
          <Link to="/students" className="small">
            Browse students
          </Link>
        </div>
        <div className="stat">
          <span className="stat-label">Staff</span>
          <span className="stat-value">{number.format(s.staff.total)}</span>
          <Link to="/staff" className="small">
            Open directory
          </Link>
        </div>
        <div className={`stat ${s.openFailures ? 'stat-alert' : ''}`}>
          <span className="stat-label">Open failures</span>
          <span className="stat-value">{number.format(s.openFailures)}</span>
          <Link to="/failures" className="small">
            Inspect failures
          </Link>
        </div>
        <div className="stat">
          <span className="stat-label">Integrations healthy</span>
          <span className="stat-value">
            {s.integrations.filter((i) => i.healthStatus === 'healthy').length}/
            {s.integrations.length}
          </span>
          <Link to="/integrations" className="small">
            View integrations
          </Link>
        </div>
      </section>

      <div className="grid-2">
        <section className="panel" aria-labelledby="int-heading">
          <h2 id="int-heading">Source systems</h2>
          {s.integrations.length === 0 ? (
            <EmptyState title="No integrations configured">
              Run <code>npm run db:seed</code>.
            </EmptyState>
          ) : (
            <ul className="source-list">
              {s.integrations.map((i) => (
                <li key={i.key}>
                  <div>
                    <Link to={`/integrations/${i.key}`}>
                      <strong>{i.name}</strong>
                    </Link>
                    <span className="muted small block">
                      Last full sync {timeAgo(i.lastSuccessfulSyncAt)} · {i.openFailures} open
                      failure(s){i.enabled ? '' : ' · disabled'}
                    </span>
                  </div>
                  <StatusBadge value={i.healthStatus} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="panel" aria-labelledby="chart-heading">
          <h2 id="chart-heading">Sync outcomes, last 7 days</h2>
          <RunsChart days={s.runsLast7Days} />
        </section>
        <section className="panel" aria-labelledby="students-heading">
          <h2 id="students-heading">Students by enrolment status</h2>
          <Breakdown items={s.students.byStatus} />
        </section>
        <section className="panel" aria-labelledby="staff-heading">
          <h2 id="staff-heading">Staff by employment status</h2>
          <Breakdown items={s.staff.byStatus} />
        </section>
      </div>

      <section className="panel" aria-labelledby="recent-heading">
        <div className="panel-header">
          <h2 id="recent-heading">Recent synchronisations</h2>
          <Link to="/runs">Full history</Link>
        </div>
        {s.recentRuns.length ? (
          <RunsTable runs={s.recentRuns} />
        ) : (
          <EmptyState title="No runs yet" />
        )}
      </section>
    </>
  );
}
