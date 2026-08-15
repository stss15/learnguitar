import { expect, test } from './fixtures';
import { expectNoWcagViolations, openApp, tabTo } from './helpers';

test('14 — denied microphone permission has a clear recovery message', async ({ page }) => {
  await page.addInitScript(() => {
    const deny = () => Promise.reject(new DOMException('Permission denied by browser test', 'NotAllowedError'));
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: deny,
      });
    }
  });
  await openApp(page, '/practice/tuner');
  await page.getByRole('button', { name: 'Start listening' }).click();

  await expect(page.getByRole('alert')).toContainText('Microphone access is blocked');
  await expect(page.getByRole('alert')).toContainText('macOS privacy settings');
  await expect(page.getByRole('button', { name: 'Start listening' })).toBeEnabled();
});

test('15 — primary areas can be reached using only the keyboard', async ({ page }) => {
  await openApp(page, '/today');

  const destinations = [
    { name: 'Learn', url: /#\/learn$/ },
    { name: 'Practice', url: /#\/practice$/ },
    { name: 'Ear Training', url: /#\/ear-training$/ },
    { name: 'Music', url: /#\/library$/ },
    { name: 'Journal', url: /#\/journal$/ },
    { name: 'Settings', url: /#\/settings$/ },
  ];
  for (const destination of destinations) {
    await tabTo(page, destination.name);
    await expect(page.locator(':focus')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(destination.url);
  }
});

test('dark appearance and reduced motion persist without accessibility regressions', async ({ page }) => {
  await openApp(page, '/settings');
  await page.getByLabel('Appearance').selectOption('dark');
  await page.getByLabel('Motion').selectOption('reduce');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByLabel('Motion')).toHaveValue('reduce');
  await expectNoWcagViolations(page);

  await page.reload();
  await expect(page.getByLabel('Appearance')).toHaveValue('dark');
  await expect(page.getByLabel('Motion')).toHaveValue('reduce');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('main screens have no automated WCAG A/AA violations', async ({ page }) => {
  test.setTimeout(60_000);
  const screens = [
    '/today',
    '/learn',
    '/practice',
    '/practice/tuner',
    '/ear-training',
    '/library',
    '/journal',
    '/settings',
  ];

  for (const route of screens) {
    await openApp(page, route);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectNoWcagViolations(page);
  }
});
