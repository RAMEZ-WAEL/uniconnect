import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, errorMessage } from '../api/client';
import type { Failure, Page, SyncRun } from '../api/types';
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
  SearchInput,
  Select,
  StatusBadge,
} from '../components/ui';
import { formatDateTime, humanize } from '../lib/format';
import { useListParams, usePageFallback, useSearchText } from '../lib/useListParams';

function FailureDetail({ failure, onClose }: { failure: Failure; onClose: () => void }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [dismissOpen, setDismissOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLElement>(null);
  // Below 1100 px the panel is not next to the list, so opening a record has to lead to it.
  useEffect(() => {
    if (window.innerWidth <= 1100) panel.current?.scrollIntoView();
  }, []);
  const retry = useMutation({
    mutationFn: () => api<SyncRun>(`/failures/${failure.id}/retry`, { method: 'POST' }),
    onSuccess: (run) => {
      void queryClient.invalidateQueries();
      navigate(`/runs/${run.id}`);
    },
    onError: (err) => setError(errorMessage(err)),
  });
  const dismiss = useMutation({
    mutationFn: () =>
      api<Failure>(`/failures/${failure.id}/dismiss`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      setDismissOpen(false);
      void queryClient.invalidateQueries();
      onClose();
    },
    onError: (err) => {
      setDismissOpen(false);
      setError(errorMessage(err));
    },
  });
  const issues =
    (failure.details as { issues?: { path: string; message: string }[] } | null)?.issues ?? [];

  return (
    <section ref={panel} className="panel detail-panel" aria-labelledby="failure-h">
      <div className="panel-header">
        <h2 id="failure-h">
          Failure: <span className="mono">{failure.externalId}</span>
        </h2>
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {error ? (
        <Notice tone="bad" onClose={() => setError(null)}>
          {error}
        </Notice>
      ) : null}
      <KeyValue
        items={[
          ['Status', <StatusBadge key="s" value={failure.status} />],
          ['Source', failure.source.name],
          ['Category', <StatusBadge key="c" value={failure.category} />],
          ['Error code', <code key="e">{failure.errorCode}</code>],
          ['Message', failure.message],
          ['Attempts', String(failure.attempts)],
          [
            'First seen',
            <span key="f">
              {formatDateTime(failure.firstSeenAt)} (run <RunLink id={failure.firstRunId} />)
            </span>,
          ],
          [
            'Last seen',
            <span key="l">
              {formatDateTime(failure.lastSeenAt)} (run <RunLink id={failure.lastRunId} />)
            </span>,
          ],
          ...(failure.resolvedAt
            ? [
                [
                  failure.status === 'dismissed' ? 'Dismissed' : 'Resolved',
                  formatDateTime(failure.resolvedAt),
                ] as [string, string],
              ]
            : []),
          ...(failure.dismissReason
            ? [
                [
                  'Dismiss reason',
                  `${failure.dismissReason} (${failure.dismissedBy ?? 'unknown'})`,
                ] as [string, string],
              ]
            : []),
        ]}
      />
      {issues.length ? (
        <>
          <h3>Validation issues</h3>
          <ul className="issues">
            {issues.map((i, n) => (
              <li key={n}>
                <code>{i.path}</code> {i.message}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h3>Record as received from the source</h3>
      {failure.payload ? (
        <pre className="payload" tabIndex={0} aria-label="Record payload">
          {JSON.stringify(failure.payload, null, 2)}
        </pre>
      ) : (
        <p className="muted">No payload was captured (the record could not be fetched).</p>
      )}
      {failure.status === 'open' ? (
        <div className="form-actions">
          {can('failures:retry') ? (
            <Button variant="primary" busy={retry.isPending} onClick={() => retry.mutate()}>
              Retry this record
            </Button>
          ) : null}
          {can('failures:dismiss') ? (
            <Button variant="danger" onClick={() => setDismissOpen(true)}>
              Dismiss…
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={dismissOpen}
        title="Dismiss this failure?"
        variant="danger"
        confirmLabel="Dismiss failure"
        busy={dismiss.isPending}
        confirmDisabled={reason.trim().length < 3}
        onConfirm={() => dismiss.mutate()}
        onCancel={() => setDismissOpen(false)}
      >
        <p>
          The record stays out of UniConnect until the source sends a valid version. The dismissal
          is recorded in the audit log.
        </p>
        <div className="field">
          <label htmlFor="dismiss-reason">Reason (required)</label>
          <textarea
            id="dismiss-reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>
    </section>
  );
}

export function FailuresPage() {
  const { values, page, set, setPage, href } = useListParams(
    ['status', 'source', 'category', 'q', 'id'] as const,
    { status: 'open' },
    ['id'], // opening a record leaves the list where it is
  );
  const [search, setSearch] = useSearchText(values.q, (text) => set({ q: text, id: '' }));

  const list = useQuery({
    queryKey: ['failures', values.status, values.source, values.category, values.q, page],
    queryFn: () =>
      api<Page<Failure>>('/failures', {
        query: {
          status: values.status,
          source: values.source,
          category: values.category,
          q: values.q,
          page,
          pageSize: 20,
        },
      }),
    placeholderData: (prev) => prev,
  });
  usePageFallback(list.data?.pagination, page, setPage);
  const detail = useQuery({
    queryKey: ['failures', 'detail', values.id],
    queryFn: () => api<Failure>(`/failures/${values.id}`),
    enabled: !!values.id,
  });

  return (
    <>
      <PageHeader
        title="Failures"
        description="Source records that could not be imported, with the reason and the original payload."
      />
      <div className="filters">
        <SearchInput
          label="Search"
          value={search}
          onChange={setSearch}
          placeholder="Record id or message"
        />
        <Select
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v, id: '' })}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'resolved', label: 'Resolved' },
            { value: 'dismissed', label: 'Dismissed' },
            { value: 'all', label: 'All' },
          ]}
        />
        <Select
          label="Source"
          value={values.source}
          onChange={(v) => set({ source: v, id: '' })}
          options={[
            { value: '', label: 'All sources' },
            { value: 'sis', label: 'Student Information System' },
            { value: 'hr', label: 'HR / Staff Directory' },
          ]}
        />
        <Select
          label="Category"
          value={values.category}
          onChange={(v) => set({ category: v, id: '' })}
          options={[
            { value: '', label: 'Any category' },
            { value: 'validation', label: 'Validation' },
            { value: 'conflict', label: 'Conflict' },
            { value: 'transient', label: 'Transient' },
          ]}
        />
      </div>
      <div className={values.id ? 'split' : ''}>
        <div>
          {list.isPending ? (
            <Loading />
          ) : list.isLoadingError ? (
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          ) : list.data.data.length === 0 ? (
            <EmptyState
              title={
                values.status === 'open' ? 'No open failures' : 'No failures match these filters'
              }
            >
              {values.status === 'open'
                ? 'Every record from the last runs was imported or intentionally skipped.'
                : null}
            </EmptyState>
          ) : (
            <>
              <RefreshError query={list} />
              <div className="table-wrap stack">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Record</th>
                      <th scope="col">Source</th>
                      <th scope="col">Category</th>
                      <th scope="col">Message</th>
                      <th scope="col" className="num in-detail">
                        Attempts
                      </th>
                      <th scope="col" className="in-detail">
                        Last seen
                      </th>
                      <th scope="col" className="in-detail">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.data.map((f) => (
                      <tr key={f.id} className={values.id === f.id ? 'selected' : ''}>
                        <td data-label="Record">
                          <Link to={href({ id: f.id })} className="mono">
                            {f.externalId}
                          </Link>
                        </td>
                        <td data-label="Source">{f.source.key.toUpperCase()}</td>
                        <td data-label="Category">
                          <StatusBadge value={f.category} />
                        </td>
                        <td data-label="Message">{f.message}</td>
                        <td data-label="Attempts" className="num in-detail">
                          {f.attempts}
                        </td>
                        <td data-label="Last seen" className="in-detail">
                          {formatDateTime(f.lastSeenAt)}
                        </td>
                        <td data-label="Status" className="in-detail">
                          <StatusBadge value={f.status} label={humanize(f.status)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination {...list.data.pagination} onPage={setPage} label="failures" />
            </>
          )}
        </div>
        {values.id ? (
          detail.isPending ? (
            <Loading />
          ) : detail.isLoadingError ? (
            <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
          ) : (
            <FailureDetail
              key={detail.data.id + detail.data.status}
              failure={detail.data}
              onClose={() => set({ id: '' })}
            />
          )
        ) : null}
      </div>
    </>
  );
}
