import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type { Facet, Page, StaffMember } from '../api/types';
import { SortHeader, SortSelect } from '../components/SortHeader';
import {
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  Pagination,
  RefreshError,
  SearchInput,
  Select,
  StatusBadge,
} from '../components/ui';
import { formatDate, humanize } from '../lib/format';
import { useListParams, usePageFallback, useSearchText } from '../lib/useListParams';

export function StaffPage() {
  const { values, page, set, setPage } = useListParams(
    ['q', 'status', 'department', 'category', 'sort', 'dir'] as const,
    { sort: 'name', dir: 'asc' },
  );
  const [search, setSearch] = useSearchText(values.q, (text) => set({ q: text }));

  const facets = useQuery({
    queryKey: ['staff', 'facets'],
    queryFn: () => api<{ departments: Facet[]; statuses: Facet[] }>('/staff/facets'),
  });
  const list = useQuery({
    queryKey: ['staff', values, page],
    queryFn: () => api<Page<StaffMember>>('/staff', { query: { ...values, page, pageSize: 25 } }),
    placeholderData: (prev) => prev,
  });
  usePageFallback(list.data?.pagination, page, setPage);
  const filtered = !!(values.q || values.status || values.department || values.category);

  return (
    <>
      <PageHeader
        title="Staff directory"
        description="Staff records synchronised from the HR / Staff Directory."
      />
      <div className="filters">
        <SearchInput
          label="Search"
          value={search}
          onChange={setSearch}
          placeholder="Name, email, title or personnel no."
        />
        <Select
          label="Department"
          value={values.department}
          onChange={(v) => set({ department: v })}
          options={[
            { value: '', label: 'All departments' },
            ...(facets.data?.departments ?? []).map((f) => ({
              value: f.value,
              label: `${f.label} (${f.count})`,
            })),
          ]}
        />
        <Select
          label="Employment status"
          value={values.status}
          onChange={(v) => set({ status: v })}
          options={[
            { value: '', label: 'Any status' },
            ...(facets.data?.statuses ?? []).map((f) => ({
              value: f.value,
              label: `${humanize(f.label)} (${f.count})`,
            })),
          ]}
        />
        <Select
          label="Category"
          value={values.category}
          onChange={(v) => set({ category: v })}
          options={[
            { value: '', label: 'Academic and professional' },
            { value: 'academic', label: 'Academic' },
            { value: 'professional', label: 'Professional services' },
          ]}
        />
        <SortSelect
          values={values}
          set={set}
          options={[
            { field: 'name', label: 'Name' },
            { field: 'employeeNumber', label: 'Personnel no.' },
            { field: 'department', label: 'Department' },
            { field: 'startDate', label: 'Start date' },
          ]}
        />
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isLoadingError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.data.length === 0 ? (
        <EmptyState title={filtered ? 'No staff match these filters' : 'No staff yet'}>
          {filtered ? 'Try a different search.' : 'Run a sync of the HR / Staff Directory.'}
        </EmptyState>
      ) : (
        <>
          <RefreshError query={list} />
          <div className="table-wrap stack">
            <table>
              <thead>
                <tr>
                  <SortHeader label="Name" field="name" values={values} set={set} />
                  <SortHeader
                    label="Personnel no."
                    field="employeeNumber"
                    values={values}
                    set={set}
                  />
                  <th scope="col">Job title</th>
                  <SortHeader label="Department" field="department" values={values} set={set} />
                  <th scope="col">Email</th>
                  <SortHeader label="Start date" field="startDate" values={values} set={set} />
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.data.data.map((s) => (
                  <tr key={s.id}>
                    <td data-label="Name">
                      {s.lastName}, {s.firstName}
                    </td>
                    <td data-label="Personnel no." className="mono">
                      {s.employeeNumber}
                    </td>
                    <td data-label="Job title">
                      {s.jobTitle}{' '}
                      <span className="muted small block">{humanize(s.staffCategory)}</span>
                    </td>
                    <td data-label="Department">{s.departmentName}</td>
                    <td data-label="Email" className="truncate">
                      {s.email}
                    </td>
                    <td data-label="Start date">{formatDate(s.startDate)}</td>
                    <td data-label="Status">
                      <StatusBadge value={s.employmentStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination {...list.data.pagination} onPage={setPage} label="staff members" />
        </>
      )}
    </>
  );
}
