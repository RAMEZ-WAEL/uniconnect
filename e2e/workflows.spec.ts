import { expect, test } from '@playwright/test';
import { controlSimulator, signIn } from './helpers';

test.describe.configure({ mode: 'serial' });

test('operator synchronises, inspects a failure, retries it after the source is fixed, and signs out', async ({
  page,
}) => {
  await signIn(page, 'operator');

  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Integrations' })
    .click();
  await page.getByRole('link', { name: 'Student Information System' }).click();
  await page.getByRole('button', { name: 'Sync now' }).click();
  await page.getByRole('button', { name: 'Start sync' }).click();

  await expect(page).toHaveURL(/\/runs\//);
  await expect(
    page.getByText('6 record(s) failed. See the failure details for each record.'),
  ).toBeVisible({ timeout: 20_000 });
  const counters = page.getByRole('region', { name: 'Run counters' });
  await expect(counters.getByRole('button', { name: /112\s*Created/ })).toBeVisible();

  // Inspect the conflicting record
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Failures' })
    .click();
  await page.getByRole('link', { name: 'SIS-000042' }).click();
  await expect(
    page.getByText('Student number is already used by a different SIS record').first(),
  ).toBeVisible();
  await expect(
    page.getByText('"student_no": "S2022-0041"').or(page.locator('pre.payload')),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dismiss…' })).toHaveCount(0); // admins only

  // The source system fixes its data (revision 3), then the operator retries just that record.
  await controlSimulator(page, 4201, { revision: 3 });
  await page.getByRole('button', { name: 'Retry this record' }).click();
  await expect(page).toHaveURL(/\/runs\//);
  await expect(page.getByText('All records were processed successfully.')).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText('Retry of 1 record(s)')).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto('/runs');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('viewer can browse and search but cannot start a sync, in the UI or through the API', async ({
  page,
}) => {
  await signIn(page, 'viewer');
  await page.goto('/integrations/sis');
  await expect(page.getByRole('heading', { name: 'Student Information System' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sync now' })).toHaveCount(0);

  const direct = await page.request.post('/api/v1/integrations/sis/sync', {
    headers: { origin: 'http://127.0.0.1:5174' },
  });
  expect(direct.status()).toBe(403);

  await page.goto('/students');
  await page.getByLabel('Search').fill('leila.upper70');
  await expect(
    page.getByRole('cell', { name: 'leila.upper70@student.uniconnect.test' }),
  ).toBeVisible();
  await expect(page.getByText('1 students · page 1 of 1')).toBeVisible();

  await page.goto('/users');
  await expect(page.getByText('You do not have access to this page')).toBeVisible();
});

test('admin manages users and sees the audit trail', async ({ page }) => {
  await signIn(page, 'admin');
  await page.goto('/users');
  await page.getByLabel('Email').fill('e2e.newuser@uniconnect.test');
  await page.getByLabel('Display name').fill('E2E New User');
  await page.getByLabel('Initial password').fill('a-long-enough-password');
  await page.getByRole('button', { name: 'Create user' }).click();
  await expect(page.getByText('Created e2e.newuser@uniconnect.test as viewer.')).toBeVisible();

  const row = page.getByRole('row', { name: /e2e\.newuser@uniconnect\.test/ });
  await row.getByRole('button', { name: 'Deactivate' }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(row.getByText('Deactivated')).toBeVisible();

  await page.goto('/audit?action=user.');
  await expect(page.getByRole('cell', { name: 'user.created' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'user.updated' })).toBeVisible();
});
