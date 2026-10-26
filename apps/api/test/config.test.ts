import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const base = {
  DATABASE_URL: 'postgres://u:secret-db-pass@localhost/db',
  SIS_BASE_URL: 'http://127.0.0.1:4101',
  HR_BASE_URL: 'http://127.0.0.1:4102',
  SIS_API_KEY: 'sis-key-123',
  HR_API_KEY: 'hr-key-1234',
};

describe('configuration', () => {
  it('parses defaults and lists of origins', () => {
    const config = loadConfig({ ...base, CORS_ORIGINS: 'http://a.test, http://b.test' });
    expect(config.corsOrigins).toEqual(['http://a.test', 'http://b.test']);
    expect(config.trustProxy).toBe(false);
    expect(config.sessionTtlMs).toBe(8 * 3600_000);
  });

  it('names invalid variables without echoing their values', () => {
    expect(() => loadConfig({ ...base, SIS_API_KEY: 'short' })).toThrow(/SIS_API_KEY/);
    try {
      loadConfig({ ...base, SIS_API_KEY: 'short', HR_BASE_URL: 'not a url' });
    } catch (error) {
      expect((error as Error).message).not.toContain('secret-db-pass');
      expect((error as Error).message).not.toContain('short,');
    }
  });

  it('requires secure cookies in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/COOKIE_SECURE/);
    expect(
      loadConfig({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'true' }).cookieSecure,
    ).toBe(true);
  });
});
