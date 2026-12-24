import { Select } from './ui';

/** The same choice as the column headers, for small screens where the headers are not shown. */
export function SortSelect({
  options,
  values,
  set,
}: {
  options: { field: string; label: string }[];
  values: Record<'sort' | 'dir', string>;
  set: (patch: Partial<Record<'sort' | 'dir', string>>) => void;
}) {
  return (
    <div className="small-screen-only">
      <Select
        label="Sort by"
        value={`${values.sort}:${values.dir}`}
        onChange={(v) => {
          const [sort, dir] = v.split(':');
          set({ sort, dir });
        }}
        options={options.flatMap((o) => [
          { value: `${o.field}:asc`, label: `${o.label}, ascending` },
          { value: `${o.field}:desc`, label: `${o.label}, descending` },
        ])}
      />
    </div>
  );
}

/** Sortable column header. Sort state lives in the URL (`sort`, `dir`). */
export function SortHeader<K extends string>({
  label,
  field,
  values,
  set,
}: {
  label: string;
  field: string;
  values: Record<K | 'sort' | 'dir', string>;
  set: (patch: Partial<Record<'sort' | 'dir', string>>) => void;
}) {
  const active = values.sort === field;
  const dir = active ? values.dir : undefined;
  const ariaSort = !active ? 'none' : dir === 'desc' ? 'descending' : 'ascending';
  return (
    <th scope="col" aria-sort={ariaSort}>
      <button
        type="button"
        className="sort-btn"
        onClick={() => set({ sort: field, dir: active && dir === 'asc' ? 'desc' : 'asc' })}
      >
        {label}
        <span aria-hidden="true" className="sort-icon">
          {!active ? '↕' : dir === 'desc' ? '↓' : '↑'}
        </span>
      </button>
    </th>
  );
}
