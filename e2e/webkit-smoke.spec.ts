import { expect, test } from './fixtures';
import { openApp } from './helpers';

test('WebKit smoke — core hash routes load inside the desktop shell', async ({ page }) => {
  const routes = ['/today', '/learn', '/practice', '/ear-training', '/library', '/journal', '/settings'] as const;

  for (const route of routes) {
    await openApp(page, route);
    await expect(page).toHaveURL(new RegExp(`#${route}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
});

test('WebKit smoke — synthetic PCM reaches the tuner analyser', async ({ page }) => {
  await openApp(page, '/practice/tuner');
  await page.getByRole('button', { name: /String 5, A2/ }).click();
  await page.getByText('Audio debug · development only').click();
  await page.getByRole('button', { name: 'Feed synthetic A2' }).click();

  await expect(page.locator('.tuner-note')).toHaveText('A2', { timeout: 12_000 });
  await expect(page.locator('.frequency')).toHaveText(/110\.0\d Hz/);
  await expect(page.locator('.tuner-bench')).toHaveClass(/in-tune/);
});

test('WebKit smoke — reference audio starts from a gesture and settings persist', async ({ page }) => {
  await openApp(page, '/learn');
  await page.getByRole('button', { name: 'Replay target' }).click();
  await expect(page.getByText('Reference finished · microphone is off')).toBeVisible();

  await openApp(page, '/settings');
  await page.getByLabel('Appearance').selectOption('dark');
  await page.getByLabel('Motion').selectOption('reduce');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.getByLabel('Appearance')).toHaveValue('dark');
  await expect(page.getByLabel('Motion')).toHaveValue('reduce');
});
