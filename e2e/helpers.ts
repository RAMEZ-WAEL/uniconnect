import { type BrowserContext, type Page, expect } from '@playwright/test';

export const PASSWORDS = {
  admin: 'e2e-admin-password',
  operator: 'e2e-operator-password',
  viewer: 'e2e-viewer-password',
} as const;

/** Signs in through the form, the way a person does. */
export async function signIn(page: Page, role: keyof typeof PASSWORDS) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(`${role}@uniconnect.test`);
  await page.getByLabel('Password').fill(PASSWORDS[role]);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

const sessions = new Map<string, Awaited<ReturnType<BrowserContext['cookies']>>>();

/**
 * Starts a test as `role` with one session shared by all tests, because signing in for each of
 * them runs into the login rate limit. Tests that sign out use `signIn`.
 */
export async function startAs(page: Page, role: keyof typeof PASSWORDS) {
  const cookies = sessions.get(role);
  if (!cookies) {
    await signIn(page, role);
    sessions.set(role, await page.context().cookies());
    return;
  }
  await page.context().addCookies(cookies);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

/** Changes simulator state through its control endpoint (the same thing `npm run sim:*` does). */
export async function controlSimulator(page: Page, port: number, body: unknown) {
  const res = await page.request.post(`http://127.0.0.1:${port}/__control/state`, {
    headers: { 'x-control-token': 'e2e-control-token' },
    data: body,
  });
  expect(res.ok()).toBe(true);
}
