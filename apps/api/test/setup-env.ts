import { existsSync } from 'node:fs';
import path from 'node:path';

// Load the repository .env (if present) so TEST_DATABASE_URL is available. Real env vars win.
const envFile = path.resolve(import.meta.dirname, '../../../.env');
if (existsSync(envFile)) {
  const saved = { ...process.env };
  process.loadEnvFile(envFile);
  Object.assign(process.env, saved);
}
