import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  COOKIE_SECURE: bool.default(false),
  SESSION_TTL_HOURS: z.coerce.number().min(0.1).max(168).default(8),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  SIS_BASE_URL: z.url(),
  HR_BASE_URL: z.url(),
  SIS_API_KEY: z.string().min(8, 'SIS_API_KEY must be at least 8 characters'),
  HR_API_KEY: z.string().min(8, 'HR_API_KEY must be at least 8 characters'),
  HEALTH_CHECK_INTERVAL_SECONDS: z.coerce.number().int().min(0).default(60),
  TRUST_PROXY: bool.default(false),
});

export interface AppConfig {
  env: 'development' | 'test' | 'production';
  logLevel: string;
  host: string;
  port: number;
  corsOrigins: string[];
  cookieSecure: boolean;
  sessionTtlMs: number;
  databaseUrl: string;
  sources: Record<'sis' | 'hr', { baseUrl: string; apiKey: string }>;
  healthCheckIntervalMs: number;
  /** True when exactly one reverse proxy, which you control, is in front of the API. */
  trustProxy: boolean;
  loginRateLimit: { max: number; windowMs: number };
}

/** Parses and validates configuration. Error messages name variables but never echo their values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const e = parsed.data;
  if (e.NODE_ENV === 'production' && !e.COOKIE_SECURE) {
    throw new Error('Invalid configuration: COOKIE_SECURE must be true in production');
  }
  return {
    env: e.NODE_ENV,
    logLevel: e.LOG_LEVEL,
    host: e.API_HOST,
    port: e.API_PORT,
    corsOrigins: e.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    cookieSecure: e.COOKIE_SECURE,
    sessionTtlMs: e.SESSION_TTL_HOURS * 3600_000,
    databaseUrl: e.DATABASE_URL,
    sources: {
      sis: { baseUrl: e.SIS_BASE_URL, apiKey: e.SIS_API_KEY },
      hr: { baseUrl: e.HR_BASE_URL, apiKey: e.HR_API_KEY },
    },
    healthCheckIntervalMs: e.HEALTH_CHECK_INTERVAL_SECONDS * 1000,
    trustProxy: e.TRUST_PROXY,
    loginRateLimit: { max: 10, windowMs: 60_000 },
  };
}
