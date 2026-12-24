import { describe, expect, it } from 'vitest';
import { formatDuration } from '../src/lib/format';

describe('formatDuration', () => {
  it.each([
    [null, '—'],
    [0, '0 ms'],
    [999, '999 ms'],
    [1500, '1.5 s'],
    [59_940, '59.9 s'],
    [59_970, '1 min 0 s'],
    [119_700, '2 min 0 s'],
    [125_000, '2 min 5 s'],
  ])('%s ms is shown as %s', (ms, text) => expect(formatDuration(ms)).toBe(text));
});
