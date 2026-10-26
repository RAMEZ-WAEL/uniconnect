import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../src/openapi.js';

describe('OpenAPI document', () => {
  it('matches docs/openapi.json (run `npm run openapi:export` after changing routes)', async () => {
    const committed = JSON.parse(
      await readFile(path.resolve(import.meta.dirname, '../../../docs/openapi.json'), 'utf8'),
    );
    expect(JSON.parse(JSON.stringify(await buildOpenApiDocument()))).toEqual(committed);
  });

  it('documents every API route with a summary and error responses', async () => {
    const doc = (await buildOpenApiDocument()) as {
      paths: Record<
        string,
        Record<string, { summary?: string; responses: Record<string, unknown> }>
      >;
    };
    const operations = Object.entries(doc.paths).flatMap(([p, ops]) =>
      Object.entries(ops).map(([m, op]) => ({ path: p, method: m, op })),
    );
    expect(operations.length).toBeGreaterThanOrEqual(30);
    for (const { path: p, op } of operations) {
      expect(op.summary, p).toBeTruthy();
      if (!p.startsWith('/api/v1/health') && p !== '/api/v1/auth/logout')
        expect(
          Object.keys(op.responses).some((code) => code.startsWith('4')),
          p,
        ).toBe(true);
    }
  });
});
