import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Facet, Page, Student } from '../api/types';
import { SortHeader } from '../components/SortHeader';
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
import { formatDateTime, humanize } from '../lib/format';
import { useDebounced, useListParams } from '../lib/useListParams';

export function StudentsPage() {
  const { values, page, set, setPage } = useListParams(
    ['q', 'status', 'program', 'sort', 'dir'] as const,
    { sort: 'name', dir: 'asc' },
  );
  const [search, setSearch] = useState(values.q);
  const debounced = useDebounced(search);
  useEffect(() => {
    if (debounced !== values.q) set({ q: debounced });
  }, [debounced]); // eslint-disable-line react-hooks/exhaustive-deps -- only react to the debounced text

  const facets = useQuery({
    queryKey: ['students', 'facets'],
    queryFn: () => api<{ programs: Facet[]; statuses: Facet[] }>('/students/facets'),
  });
  const list = useQuery({
    queryKey: ['students', values, page],
    queryFn: () => api<Page<Student>>('/students', { query: { ...values, page, pageSize: 25 } }),
    placeholderData: (prev) => prev,
  });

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
      </div>
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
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
          <div className="table-wrap">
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
                    <td>
                      {s.lastName}, {s.firstName}
                    </td>
                    <td className="mono">{s.studentNumber}</td>
                    <td className="truncate">{s.email}</td>
                    <td>
                      {s.programName} <span className="muted small">({s.programCode})</span>
                    </td>
                    <td>{s.intakeYear}</td>
                    <td>
                      <StatusBadge value={s.enrollmentStatus} />
                    </td>
                    <td>{formatDateTime(s.lastChangedAt)}</td>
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
