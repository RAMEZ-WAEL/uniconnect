import { buildApp } from './app.js';
import type { AppConfig } from './config.js';
import type { Db } from './db/pool.js';

/** Builds the OpenAPI document from the live route definitions (no database connection needed). */
export async function buildOpenApiDocument(): Promise<unknown> {
  const config: AppConfig = {
    env: 'development',
    logLevel: 'silent',
    host: '127.0.0.1',
    port: 0,
    corsOrigins: [],
    cookieSecure: false,
    sessionTtlMs: 1,
    databaseUrl: 'postgres://unused',
    sources: {
      sis: { baseUrl: 'http://unused', apiKey: 'unused' },
      hr: { baseUrl: 'http://unused', apiKey: 'unused' },
    },
    healthCheckIntervalMs: 0,
    trustProxy: false,
    loginRateLimit: { max: 1, windowMs: 1000 },
  };
  const app = await buildApp({
    config,
    db: {} as Db,
    adapterFor: () => {
      throw new Error('not used');
    },
    logger: false,
  });
  await app.ready();
  const doc = app.swagger();
  await app.close();
  return doc;
}
