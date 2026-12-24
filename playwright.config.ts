import { defineConfig, devices } from '@playwright/test';

// End-to-end tests run the full stack on dedicated ports against the isolated `uniconnect_e2e`
// database, so they never touch development data.
process.loadEnvFile?.('.env');
const E2E_DB = process.env.E2E_DATABASE_URL ?? '';
const ports = { sis: 4201, hr: 4202, api: 4100, web: 5174 };
const shared = {
  SIS_BASE_URL: `http://127.0.0.1:${ports.sis}`,
  HR_BASE_URL: `http://127.0.0.1:${ports.hr}`,
  SIS_API_KEY: 'e2e-sis-api-key',
  HR_API_KEY: 'e2e-hr-api-key',
  SIMULATOR_CONTROL_TOKEN: 'e2e-control-token',
};

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list'], ['html', { open: 'never' }]],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: `http://127.0.0.1:${ports.web}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // The workflows start from an empty system; the other tests use what they leave behind.
    { name: 'workflows', testMatch: 'workflows.spec.ts', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'chromium',
      testIgnore: 'workflows.spec.ts',
      dependencies: ['workflows'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'npx tsx apps/simulators/src/main.ts sis',
      url: `${shared.SIS_BASE_URL}/health`,
      env: { ...shared, SIS_PORT: String(ports.sis) },
      reuseExistingServer: false,
    },
    {
      command: 'npx tsx apps/simulators/src/main.ts hr',
      url: `${shared.HR_BASE_URL}/health`,
      env: { ...shared, HR_PORT: String(ports.hr) },
      reuseExistingServer: false,
    },
    {
      command: 'npx tsx apps/api/src/db/e2e-prepare.ts && npx tsx apps/api/src/main.ts',
      url: `http://127.0.0.1:${ports.api}/api/v1/health/ready`,
      env: {
        ...shared,
        E2E_DATABASE_URL: E2E_DB,
        DATABASE_URL: E2E_DB,
        API_PORT: String(ports.api),
        CORS_ORIGINS: `http://127.0.0.1:${ports.web}`,
        LOG_LEVEL: 'warn',
        HEALTH_CHECK_INTERVAL_SECONDS: '0',
        NODE_ENV: 'test',
      },
      timeout: 60_000,
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev -w @uniconnect/web',
      url: `http://127.0.0.1:${ports.web}`,
      env: { WEB_PORT: String(ports.web), VITE_API_PROXY_TARGET: `http://127.0.0.1:${ports.api}` },
      reuseExistingServer: false,
    },
  ],
});
