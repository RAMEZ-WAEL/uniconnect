import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

type Patch<K extends string> = Partial<Record<K | 'page', string>>;

/**
 * List state (page, filters, search) kept in the URL so back/forward and shared links work.
 * Changing any filter resets to page 1, except for the keys in `keepPage`: they open something
 * next to the list and leave the list itself alone.
 */
export function useListParams<K extends string>(
  keys: readonly K[],
  defaults: Partial<Record<K, string>> = {},
  keepPage: readonly K[] = [],
) {
  const [params, setParams] = useSearchParams();
  const get = (k: K) => params.get(k) ?? defaults[k] ?? '';
  const values = Object.fromEntries(keys.map((k) => [k, get(k)])) as Record<K, string>;
  const page = Math.max(1, Math.floor(Number(params.get('page') ?? 1)) || 1);

  const next = (current: URLSearchParams, patch: Patch<K>) => {
    const result = new URLSearchParams(current);
    for (const [k, v] of Object.entries(patch) as [K | 'page', string | undefined][]) {
      if (v === undefined || v === '' || v === defaults[k as K]) result.delete(k);
      else result.set(k, v);
      if (k !== 'page' && !('page' in patch) && !keepPage.includes(k)) result.delete('page');
    }
    return result;
  };
  const set = useCallback(
    (patch: Patch<K>) => setParams((prev) => next(prev, patch), { replace: true }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the other inputs are static per page
    [setParams],
  );

  return {
    values,
    page,
    set,
    setPage: (p: number) => set({ page: p > 1 ? String(p) : '' } as Patch<K>),
    /** The address this list would have after `patch`, for links. */
    href: (patch: Patch<K>) => `?${next(params, patch)}`,
  };
}

/**
 * Text of a search box whose committed value lives in the URL. Typing commits after a short pause.
 * When the URL changes from outside (a menu link, the back button) the box follows it.
 */
export function useSearchText(urlValue: string, commit: (value: string) => void, ms = 300) {
  const [text, setText] = useState(urlValue);
  const committed = useRef(urlValue);
  const latestCommit = useRef(commit);
  useEffect(() => {
    latestCommit.current = commit;
  });
  useEffect(() => {
    if (urlValue === committed.current) return;
    committed.current = urlValue;
    setText(urlValue);
  }, [urlValue]);
  useEffect(() => {
    if (text === committed.current) return;
    const timer = setTimeout(() => {
      committed.current = text;
      latestCommit.current(text);
    }, ms);
    return () => clearTimeout(timer);
  }, [text, ms]);
  return [text, setText] as const;
}

/** An old link can point past the last page. Show the last page instead of an empty list. */
export function usePageFallback(
  pagination: { totalPages: number } | undefined,
  page: number,
  setPage: (page: number) => void,
) {
  const last = pagination?.totalPages;
  useEffect(() => {
    if (last !== undefined && page > last) setPage(last);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setPage is new on every render
  }, [last, page]);
}
