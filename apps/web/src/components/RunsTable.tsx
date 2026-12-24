import { Link } from 'react-router';
import type { SyncRun } from '../api/types';
import { formatDateTime, formatDuration, number } from '../lib/format';
import { StatusBadge } from './ui';

export function RunsTable({ runs, showSource = true }: { runs: SyncRun[]; showSource?: boolean }) {
  return (
    <div className="table-wrap stack dense">
      <table>
        <thead>
          <tr>
            <th scope="col">Run</th>
            {showSource ? <th scope="col">Source</th> : null}
            <th scope="col">Status</th>
            <th scope="col">Started</th>
            <th scope="col" className="num">
              Duration
            </th>
            <th scope="col" className="num">
              Fetched
            </th>
            <th scope="col" className="num">
              Created
            </th>
            <th scope="col" className="num">
              Updated
            </th>
            <th scope="col" className="num">
              Unchanged
            </th>
            <th scope="col" className="num">
              Skipped
            </th>
            <th scope="col" className="num">
              Failed
            </th>
            <th scope="col">Trigger</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id}>
              <td data-label="Run">
                <Link to={`/runs/${r.id}`} className="mono">
                  {r.id.slice(0, 8)}
                </Link>
              </td>
              {showSource ? <td data-label="Source">{r.source.name}</td> : null}
              <td data-label="Status">
                <StatusBadge value={r.status} />
              </td>
              <td data-label="Started">{formatDateTime(r.startedAt ?? r.createdAt)}</td>
              <td data-label="Duration" className="num">
                {formatDuration(r.durationMs)}
              </td>
              <td data-label="Fetched" className="num">
                {number.format(r.counts.fetched)}
              </td>
              <td data-label="Created" className="num">
                {number.format(r.counts.created)}
              </td>
              <td data-label="Updated" className="num">
                {number.format(r.counts.updated)}
              </td>
              <td data-label="Unchanged" className="num">
                {number.format(r.counts.unchanged)}
              </td>
              <td data-label="Skipped" className="num">
                {number.format(r.counts.skipped)}
              </td>
              <td data-label="Failed" className={`num ${r.counts.failed ? 'text-bad' : ''}`}>
                {number.format(r.counts.failed)}
              </td>
              <td data-label="Trigger">
                {r.trigger === 'retry' ? `Retry (${r.scopeSize ?? 0})` : 'Manual'}
                {r.triggeredBy ? (
                  <span className="muted block small who" title={r.triggeredBy}>
                    {r.triggeredBy}
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
