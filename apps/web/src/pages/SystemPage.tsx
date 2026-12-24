import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type { SystemStatus } from '../api/types';
import {
  ErrorState,
  KeyValue,
  Loading,
  PageHeader,
  RefreshError,
  StatusBadge,
} from '../components/ui';
import { formatDateTime, formatDuration } from '../lib/format';

function uptime(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min ${seconds % 60} s`;
}

export function SystemPage() {
  const q = useQuery({
    queryKey: ['system'],
    queryFn: () => api<SystemStatus>('/system/status'),
    refetchInterval: 10_000,
  });
  if (q.isPending) return <Loading />;
  if (q.isLoadingError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const s = q.data;
  return (
    <>
      <PageHeader
        title="System status"
        description="Health of the API, its database and the connected source systems. Refreshes every 10 seconds."
      />
      <RefreshError query={q} />
      <div
        className={`run-banner run-${s.status === 'ok' ? 'succeeded' : 'partially_failed'}`}
        role="status"
      >
        <StatusBadge
          value={s.status === 'ok' ? 'healthy' : 'degraded'}
          label={s.status === 'ok' ? 'All systems operational' : 'Degraded'}
        />
        <span>
          {s.status === 'ok'
            ? 'The API, database and all source systems are reachable.'
            : 'At least one dependency is down or degraded. See below.'}
        </span>
      </div>
      <div className="grid-2">
        <section className="panel" aria-labelledby="api-h">
          <h2 id="api-h">API</h2>
          <KeyValue
            items={[
              ['Version', s.version],
              ['Environment', s.environment],
              ['Node.js', s.nodeVersion],
              ['Started', formatDateTime(s.startedAt)],
              ['Uptime', uptime(s.uptimeSeconds)],
              ['Active sync runs', String(s.activeRuns)],
              ['Active sessions', String(s.sessions.active)],
            ]}
          />
        </section>
        <section className="panel" aria-labelledby="db-h">
          <h2 id="db-h">Database</h2>
          <KeyValue
            items={[
              ['PostgreSQL', <StatusBadge key="d" value={s.database.ok ? 'healthy' : 'down'} />],
              [
                'Query latency',
                s.database.latencyMs === null ? '—' : formatDuration(s.database.latencyMs),
              ],
              [
                'Schema version',
                s.database.schemaVersion === null
                  ? 'not migrated'
                  : String(s.database.schemaVersion),
              ],
              ['Error', s.database.error ?? '—'],
            ]}
          />
        </section>
      </div>
      <section className="panel" aria-labelledby="src-h">
        <h2 id="src-h">Source systems</h2>
        <div className="table-wrap stack">
          <table>
            <thead>
              <tr>
                <th scope="col">System</th>
                <th scope="col">Health</th>
                <th scope="col">Last checked</th>
                <th scope="col" className="num">
                  Latency
                </th>
                <th scope="col">Error</th>
              </tr>
            </thead>
            <tbody>
              {s.integrations.map((i) => (
                <tr key={i.key}>
                  <td data-label="System">{i.name}</td>
                  <td data-label="Health">
                    <StatusBadge value={i.healthStatus} />
                  </td>
                  <td data-label="Last checked">{formatDateTime(i.checkedAt)}</td>
                  <td data-label="Latency" className="num">
                    {i.latencyMs === null ? '—' : formatDuration(i.latencyMs)}
                  </td>
                  <td data-label="Error">{i.error ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
