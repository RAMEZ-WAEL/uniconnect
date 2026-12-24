import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';
import { controlSimulator, signIn, startAs } from './helpers.js';

/** Each test reproduces a defect found by using the finished screens carelessly on purpose. */

const HR = 4202;
const SIS = 4201;
const PAGES = [
  '/',
  '/integrations',
  '/integrations/sis',
  '/runs',
  '/failures',
  '/students',
  '/staff',
  '/users',
  '/audit',
  '/system',
];

async function sync(page: Page, key: 'sis' | 'hr') {
  await page.goto(`/integrations/${key}`);
  await page.getByRole('button', { name: 'Sync now' }).click();
  await page.getByRole('button', { name: 'Start sync' }).click();
  await expect(page).toHaveURL(/\/runs\//);
  await expect(page.getByText(/^(Succeeded|Partially failed)$/).first()).toBeVisible({
    timeout: 30_000,
  });
}

test.beforeEach(async ({ page }) => {
  await controlSimulator(page, SIS, { revision: 1, fault: { mode: 'none' } });
  await controlSimulator(page, HR, { revision: 1, fault: { mode: 'none' } });
});

test('saving settings says so, and a health check does not throw away unsaved changes', async ({
  page,
}) => {
  await startAs(page, 'admin');
  await page.goto('/integrations/hr');
  const retries = page.getByLabel('Max retries');
  const next = (await retries.inputValue()) === '4' ? '5' : '4';
  await retries.fill(next);
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await expect(retries).toHaveValue(next);

  await page.getByLabel('Page size').fill('33');
  await page.getByRole('button', { name: 'Check health' }).click();
  await expect(page.getByText('Health check: healthy')).toBeVisible();
  await expect(page.getByLabel('Page size')).toHaveValue('33');
});

test('a dismissed failure stays dismissed while the source keeps sending the same record', async ({
  page,
}) => {
  await startAs(page, 'admin');
  await sync(page, 'sis');
  await page.goto('/failures?source=sis');
  const first = page.locator('tbody a').first();
  const record = (await first.textContent())!.trim();
  await first.click();
  await page.getByRole('button', { name: 'Dismiss…' }).click();
  await page.getByLabel('Reason (required)').fill('Known test record');
  await page.getByRole('button', { name: 'Dismiss failure' }).click();
  await expect(page.locator('tbody a', { hasText: record })).toHaveCount(0);
  await sync(page, 'sis');
  await page.goto('/failures?source=sis');
  await expect(page.locator('tbody a').first()).toBeVisible();
  await expect(page.locator('tbody a', { hasText: record })).toHaveCount(0);
  await page.goto('/failures?source=sis&status=dismissed');
  await expect(page.locator('tbody a', { hasText: record })).toHaveCount(1);
});

test('opening and closing a failure keeps the page of the list', async ({ page }) => {
  await startAs(page, 'operator');
  await page.route('**/api/v1/failures?*', async (route) => {
    // Pretend there are many failures so that a second page exists.
    const url = new URL(route.request().url());
    url.searchParams.set('page', '1');
    url.searchParams.set('status', 'all');
    const response = await route.fetch({ url: url.toString() });
    const body = await response.json();
    body.pagination = { page: 2, pageSize: 20, total: 60, totalPages: 3 };
    await route.fulfill({ response, json: body });
  });
  await page.goto('/failures?status=all&page=2');
  await page.locator('tbody a').first().click();
  await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
  await expect(page).toHaveURL(/page=2/);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/page=2/);
});

test('a page past the end shows the last page, not "no records"', async ({ page }) => {
  await startAs(page, 'viewer');
  await page.goto('/students?page=999');
  await expect(page.locator('tbody tr').first()).toBeVisible();
  await expect(page.getByText('No students yet')).toHaveCount(0);
});

test('the menu link clears an earlier search, in the box as well as in the list', async ({
  page,
}) => {
  await startAs(page, 'viewer');
  await page.goto('/students');
  const box = page.getByRole('searchbox', { name: 'Search' });
  await box.fill('S2');
  await expect(page).toHaveURL(/q=S2/);
  await page.getByRole('link', { name: 'Students', exact: true }).click();
  await expect(page).toHaveURL(/\/students$/);
  await expect(box).toHaveValue('');
});

test('a server that is down is not shown as being signed out', async ({ page }) => {
  await startAs(page, 'viewer');
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ status: 503, body: 'down' }));
  await page.goto('/staff');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect(page.url()).toContain('/staff');
});

test('the browser tab says which page is open', async ({ page }) => {
  await startAs(page, 'viewer');
  await page.goto('/runs');
  await expect(page).toHaveTitle('Sync history · UniConnect');
});

test('signing out while the server is unreachable does not pretend to have worked', async ({
  page,
}) => {
  await signIn(page, 'viewer');
  await page.route('**/api/v1/auth/logout', (route) => route.fulfill({ status: 503, body: '' }));
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You are still signed in.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.unroute('**/api/v1/auth/logout');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('a failed refresh keeps the page and the form that is being filled in', async ({ page }) => {
  await startAs(page, 'admin');
  await page.goto('/users');
  await page.getByLabel('Display name').fill('Half finished');
  await page.route('**/api/v1/users?*', (route) => route.fulfill({ status: 503, body: '' }));
  await page.getByLabel(/^Role for viewer@/).selectOption('operator');
  await page.route('**/api/v1/users/*', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({ json: { email: 'viewer@uniconnect.test' } })
      : route.fallback(),
  );
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Could not refresh')).toBeVisible();
  await expect(page.getByLabel('Display name')).toHaveValue('Half finished');
});

test('a link opens the next page at its top', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await startAs(page, 'viewer');
  const menu = page.getByRole('navigation', { name: 'Primary' });
  const row = page.locator('tbody tr').nth(20);
  // Both pages are visited first: with their data at hand they have their full length at once.
  await menu.getByRole('link', { name: 'Students' }).click();
  await expect(row).toBeVisible();
  await menu.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByRole('link', { name: 'Full history' }).scrollIntoViewIfNeeded();
  await page.evaluate('window.scrollTo(0, 400)');
  expect(await page.evaluate<number>('window.scrollY')).toBeGreaterThan(100);
  await menu.getByRole('link', { name: 'Students' }).click();
  await expect(row).toBeVisible();
  expect(await page.evaluate<number>('window.scrollY')).toBe(0);
});

test('on a phone, tapping a failure leads to its details', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await startAs(page, 'operator');
  await page.goto('/failures?status=all');
  await page.locator('tbody a').first().click();
  await expect(page.getByRole('heading', { name: /^Failure:/ })).toBeInViewport();
});

test('on a phone, lists can still be sorted', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await startAs(page, 'viewer');
  await page.goto('/students');
  const first = page.locator('tbody tr').first();
  const before = await first.textContent();
  await page.getByLabel('Sort by').selectOption('name:desc');
  await expect(first).not.toHaveText(before!);
});

for (const width of [390, 1280]) {
  test.describe(`${width} pixels wide`, () => {
    test.use({ viewport: { width, height: 844 } });

    test('no page scrolls sideways', async ({ page }) => {
      await startAs(page, 'admin');
      for (const path of PAGES) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.waitForLoadState('networkidle');
        const extra = await page.evaluate<number>(
          'document.documentElement.scrollWidth - document.documentElement.clientWidth',
        );
        expect(extra, path).toBeLessThanOrEqual(0);
      }
    });
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every page is accessible in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await startAs(page, 'admin');
    const run = page.locator('tbody a').first();
    const paths = [
      ...PAGES,
      (await run.getAttribute('href'))!,
      '/failures?status=all',
      '/nothing-here',
    ];
    for (const path of paths) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      if (path.startsWith('/failures?')) await page.locator('tbody a').first().click();
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`),
        path,
      ).toEqual([]);
    }
  });
}
