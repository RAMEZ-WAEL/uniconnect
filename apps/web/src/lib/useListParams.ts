import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

/**
 * List state (page, filters, search) kept in the URL so back/forward and shared links work.
 * Changing any filter resets to page 1. Text search is debounced.
 */
export function useListParams<K extends string>(
  keys: readonly K[],
  defaults: Partial<Record<K, string>> = {},
) {
  const [params, setParams] = useSearchParams();
  const get = (k: K) => params.get(k) ?? defaults[k] ?? '';
  const values = Object.fromEntries(keys.map((k) => [k, get(k)])) as Record<K, string>;
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1);

  const set = useCallback(
    (patch: Partial<Record<K | 'page', string>>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch) as [string, string | undefined][]) {
            if (v === undefined || v === '' || v === defaults[k as K]) next.delete(k);
            else next.set(k, v);
          }
          if (!('page' in patch)) next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- defaults is a static literal per page
    [setParams],
  );

  return {
    values,
    page,
    set,
    setPage: (p: number) => set({ page: String(p) } as Partial<Record<K | 'page', string>>),
  };
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}
