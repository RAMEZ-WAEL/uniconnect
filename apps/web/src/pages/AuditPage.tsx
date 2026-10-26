import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AuditEvent, Page } from '../api/types';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatusBadge,
} from '../components/ui';
import { formatDateTime } from '../lib/format';
import { useDebounced, useListParams } from '../lib/useListParams';

export function AuditPage() {
  const { values, page, set, setPage } = useListParams(['action', 'outcome', 'actor'] as const);
  const [actor, setActor] = useState(values.actor);
  const debounced = useDebounced(actor);
  useEffect(() => {
    if (debounced !== values.actor) set({ actor: debounced });
  }, [debounced]); // eslint-disable-line react-hooks/exhaustive-deps -- only react to the debounced text

  const q = useQuery({
    queryKey: ['audit', values, page],
    queryFn: () =>
      api<Page<AuditEvent>>('/audit-events', { query: { ...values, page, pageSize: 30 } }),
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader
        title="Audit log"
        description="Append-only record of sign-ins, permission denials, synchronisations and administrative changes."
      />
      <div className="filters">
        <Select
          label="Action"
          value={values.action}
          onChange={(v) => set({ action: v })}
          options={[
            { value: '', label: 'All actions' },
            { value: 'auth.', label: 'Sign-in / sign-out' },
            { value: 'authz.', label: 'Permission denied' },
            { value: 'sync.', label: 'Synchronisation' },
            { value: 'failure.', label: 'Failure handling' },
            { value: 'integration.', label: 'Integration changes' },
            { value: 'user.', label: 'User administration' },
          ]}
        />
        <Select
          label="Outcome"
          value={values.outcome}
          onChange={(v) => set({ outcome: v })}
          options={[
            { value: '', label: 'Any outcome' },
            { value: 'success', label: 'Success' },
            { value: 'failure', label: 'Failure' },
            { value: 'denied', label: 'Denied' },
          ]}
        />
        <SearchInput label="Actor" value={actor} onChange={setActor} placeholder="Email" />
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.data.length === 0 ? (
        <EmptyState title="No audit events match" />
      ) : (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Action</th>
                  <th scope="col">Outcome</th>
                  <th scope="col">Target</th>
                  <th scope="col">Details</th>
                </tr>
              </thead>
              <tbody>
                {q.data.data.map((e) => (
                  <tr key={e.id}>
                    <td>{formatDateTime(e.occurredAt)}</td>
                    <td>
                      {e.actorEmail ?? 'system'}
                      {e.ip ? <span className="muted small block">{e.ip}</span> : null}
                    </td>
                    <td>
                      <code>{e.action}</code>
                    </td>
                    <td>
                      <StatusBadge value={e.outcome} />
                    </td>
                    <td>
                      {e.targetType ? (
                        <span>
                          {e.targetType}{' '}
                          <span className="mono small">{e.targetId?.slice(0, 12)}</span>
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="details-cell">
                      <code>{JSON.stringify(e.details)}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination {...q.data.pagination} onPage={setPage} label="events" />
        </>
      )}
    </>
  );
}
