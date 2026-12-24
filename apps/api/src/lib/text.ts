/**
 * PostgreSQL text cannot hold a NUL character, and jsonb refuses half of a surrogate pair as well.
 * Both can arrive from a source system or a client, so they are caught before a query fails on them.
 */
// eslint-disable-next-line no-control-regex -- NUL is exactly what this looks for
const NOT_STORABLE = /\u0000|\p{Surrogate}/gu;

export const isStorable = (value: string): boolean => value.search(NOT_STORABLE) === -1;

/** Replaces what cannot be stored, for text that is only shown to people (error details, payloads). */
export const storable = (value: string): string => value.replace(NOT_STORABLE, '\ufffd');

/** JSON for a jsonb column. Works on the finished JSON, so object keys are covered too. */
export function toJsonb(value: unknown): string | null {
  const json = JSON.stringify(value);
  if (json === undefined) return null;
  // `\\` is matched first so that an escaped backslash followed by "u0000" is left alone.
  return json.replace(/\\\\|\\u(?:0000|d[89a-f][0-9a-f]{2})/gi, (match) =>
    match === '\\\\' ? match : '\ufffd',
  );
}

/** Path of the first string that cannot be stored, or null. */
export function findNotStorable(value: unknown, path = ''): string | null {
  if (typeof value === 'string') return isStorable(value) ? null : path || '(body)';
  if (value === null || typeof value !== 'object') return null;
  for (const [key, child] of Object.entries(value)) {
    const found = findNotStorable(child, path ? `${path}.${key}` : key);
    if (found) return found;
  }
  return null;
}
