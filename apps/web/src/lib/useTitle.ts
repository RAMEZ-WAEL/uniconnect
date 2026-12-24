import { useEffect } from 'react';

/** Names the browser tab after the page, so several open tabs can be told apart. */
export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · UniConnect`;
    return () => {
      document.title = 'UniConnect';
    };
  }, [title]);
}
