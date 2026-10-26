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
