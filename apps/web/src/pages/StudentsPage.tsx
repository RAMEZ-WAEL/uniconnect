import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import type { Facet, Page, Student } from '../api/types';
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
import { formatDateTime, humanize } from '../lib/format';
import { useListParams, usePageFallback, useSearchText } from '../lib/useListParams';

export function StudentsPage() {
  const { values, page, set, setPage } = useListParams(
    ['q', 'status', 'program', 'sort', 'dir'] as const,
    { sort: 'name', dir: 'asc' },
  );
  const [search, setSearch] = useSearchText(values.q, (text) => set({ q: text }));

  const facets = useQuery({
    queryKey: ['students', 'facets'],
    queryFn: () => api<{ programs: Facet[]; statuses: Facet[] }>('/students/facets'),
  });
  const list = useQuery({
    queryKey: ['students', values, page],
    queryFn: () => api<Page<Student>>('/students', { query: { ...values, page, pageSize: 25 } }),
    placeholderData: (prev) => prev,
  });
  usePageFallback(list.data?.pagination, page, setPage);

  return (
    <>
      <PageHeader
        title="Students"
        description="Student records synchronised from the Student Information System."
      />
      <div className="filters">
        <SearchInput
          label="Search"
          value={search}
          onChange={setSearch}
          placeholder="Name, email or student number"
        />
        <Select
          label="Enrolment status"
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
          label="Programme"
          value={values.program}
          onChange={(v) => set({ program: v })}
          options={[
            { value: '', label: 'All programmes' },
            ...(facets.data?.programs ?? []).map((f) => ({
              value: f.value,
              label: `${f.label} (${f.count})`,
            })),
          ]}
        />
        <SortSelect
          values={values}
          set={set}
          options={[
            { field: 'name', label: 'Name' },
            { field: 'studentNumber', label: 'Student no.' },
            { field: 'intakeYear', label: 'Intake' },
            { field: 'status', label: 'Status' },
            { field: 'lastChangedAt', label: 'Last changed' },
          ]}
        />
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isLoadingError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.data.length === 0 ? (
        <EmptyState
          title={
            values.q || values.status || values.program
              ? 'No students match these filters'
              : 'No students yet'
          }
        >
          {values.q || values.status || values.program
            ? 'Try a different search.'
            : 'Run a sync of the Student Information System.'}
        </EmptyState>
      ) : (
        <>
          <RefreshError query={list} />
          <div className="table-wrap stack">
            <table>
              <thead>
                <tr>
                  <SortHeader label="Name" field="name" values={values} set={set} />
                  <SortHeader label="Student no." field="studentNumber" values={values} set={set} />
                  <th scope="col">Email</th>
                  <th scope="col">Programme</th>
                  <SortHeader label="Intake" field="intakeYear" values={values} set={set} />
                  <SortHeader label="Status" field="status" values={values} set={set} />
                  <SortHeader
                    label="Last changed"
                    field="lastChangedAt"
                    values={values}
                    set={set}
                  />
                </tr>
              </thead>
              <tbody>
                {list.data.data.map((s) => (
                  <tr key={s.id}>
                    <td data-label="Name">
                      {s.lastName}, {s.firstName}
                    </td>
                    <td data-label="Student no." className="mono">
                      {s.studentNumber}
                    </td>
                    <td data-label="Email" className="truncate">
                      {s.email}
                    </td>
                    <td data-label="Programme">
                      {s.programName} <span className="muted small">({s.programCode})</span>
                    </td>
                    <td data-label="Intake">{s.intakeYear}</td>
                    <td data-label="Status">
                      <StatusBadge value={s.enrollmentStatus} />
                    </td>
                    <td data-label="Last changed">{formatDateTime(s.lastChangedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination {...list.data.pagination} onPage={setPage} label="students" />
        </>
      )}
    </>
  );
}
