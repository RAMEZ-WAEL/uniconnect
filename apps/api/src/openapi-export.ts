import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiDocument } from './openapi.js';

const target = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../docs/openapi.json',
);
await writeFile(target, `${JSON.stringify(await buildOpenApiDocument(), null, 2)}\n`);
console.warn(`Wrote ${path.relative(process.cwd(), target)}`);
