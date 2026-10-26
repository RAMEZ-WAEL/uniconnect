import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type { Page, SyncRun } from '../api/types';
import { RunsTable } from '../components/RunsTable';
import { EmptyState, ErrorState, Loading, PageHeader, Pagination, Select } from '../components/ui';
import { useListParams } from '../lib/useListParams';

export function RunsPage() {
  const { values, page, set, setPage } = useListParams(['source', 'status'] as const);
  const q = useQuery({
    queryKey: ['runs', values, page],
    queryFn: () => api<Page<SyncRun>>('/sync-runs', { query: { ...values, page, pageSize: 20 } }),
    refetchInterval: (query) =>
      query.state.data?.data.some((r) => r.status === 'running' || r.status === 'queued')
        ? 2000
        : false,
    placeholderData: (prev) => prev,
  });
  return (
    <>
      <PageHeader title="Sync history" description="Every synchronisation run, newest first." />
      <div className="filters">
        <Select
          label="Source"
          value={values.source}
          onChange={(v) => set({ source: v })}
          options={[
            { value: '', label: 'All sources' },
            { value: 'sis', label: 'Student Information System' },
            { value: 'hr', label: 'HR / Staff Directory' },
          ]}
        />
        <Select
          label="Status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={[
            { value: '', label: 'Any status' },
            { value: 'running', label: 'Running' },
            { value: 'succeeded', label: 'Succeeded' },
            { value: 'partially_failed', label: 'Partially failed' },
            { value: 'failed', label: 'Failed' },
          ]}
        />
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.data.length === 0 ? (
        <EmptyState title="No runs match these filters">
          Start a sync from an integration page.
        </EmptyState>
      ) : (
        <>
          <RunsTable runs={q.data.data} />
          <Pagination {...q.data.pagination} onPage={setPage} label="runs" />
        </>
      )}
    </>
  );
}
