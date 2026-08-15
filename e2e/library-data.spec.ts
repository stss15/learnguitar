import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';
import { addLibraryRiff, openApp, seedJournalEntry } from './helpers';

test('06 — a custom scale exercise can be created and selected', async ({ page }) => {
  await openApp(page, '/learn');
  await page.getByText('Exercise setup', { exact: true }).click();
  await page.getByRole('button', { name: 'Create custom scale' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create a custom scale exercise' });
  await dialog.getByLabel('Name').fill('Chromatic focus');
  await dialog.getByLabel('Intervals').fill('0, 1, 3, 5, 7, 8, 10');
  await dialog.getByLabel('Start fret').fill('3');
  await dialog.getByLabel('End fret').fill('7');
  await dialog.getByRole('button', { name: 'Create exercise' }).click();

  await expect(page.getByRole('heading', { name: /Chromatic focus/ })).toBeVisible();
  await expect(page.getByLabel('Exercise').locator('option', { hasText: 'Chromatic focus' })).toHaveCount(1);
  await expect(page.getByRole('img', { name: /Guitar fretboard, frets 2 to 8/ })).toBeVisible();
});

test('the add-music dialog asks only for the essentials and includes solos', async ({ page }) => {
  await openApp(page, '/library');
  const addButton = page.getByRole('button', { name: 'Add music' });
  await addButton.click();
  const dialog = page.getByRole('dialog', { name: 'Add music to your library' });
  await expect(dialog.locator('input, select')).toHaveCount(4);
  await expect(dialog.getByLabel('Title')).toBeVisible();
  await expect(dialog.getByLabel('Artist')).toBeVisible();
  await expect(dialog.getByLabel('Type')).toBeVisible();
  await expect(dialog.getByLabel('YouTube lesson')).toBeVisible();
  await expect(dialog.getByLabel('Type').locator('option')).toHaveText(['Riff / lick', 'Solo', 'Full song']);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(addButton).toBeFocused();
});

test('07 — a riff can be added and edited', async ({ page }) => {
  await addLibraryRiff(page, 'Quiet Test Riff');
  const row = page.locator('.library-row', { hasText: 'Quiet Test Riff' });
  await expect(row).toContainText('Local Test Artist');
  await expect(row).toContainText('Riff / lick');

  await page.getByRole('button', { name: 'Edit Quiet Test Riff' }).click();
  await page.getByLabel('Quiet Test Riff title').fill('Quiet Test Riff Revised');
  await page.getByLabel('Quiet Test Riff artist').fill('Revised Artist');
  await page.getByLabel('Quiet Test Riff progress').selectOption('learning');
  await page.getByLabel('Quiet Test Riff YouTube URL').fill('https://www.youtube.com/watch?v=2Vv-BfVoq4g');
  await row.getByRole('button', { name: 'Done' }).click();

  await expect(page.getByText('Quiet Test Riff Revised updated')).toBeVisible();
  const revised = page.locator('.library-row', { hasText: 'Quiet Test Riff Revised' });
  await expect(revised).toContainText('Revised Artist');
  await expect(revised.getByLabel('Quiet Test Riff Revised progress')).toHaveValue('learning');
  await expect(revised.getByRole('link', { name: 'Open lesson for Quiet Test Riff Revised' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=2Vv-BfVoq4g');
});

test('solos have their own lane and combine with the progress filter', async ({ page }) => {
  await openApp(page, '/library');
  await page.getByRole('tab', { name: /Solos/ }).click();
  await expect(page.locator('.library-card')).toHaveCount(20);
  await expect(page.getByRole('heading', { name: 'About a Girl' })).toBeVisible();

  await page.getByLabel('About a Girl progress').selectOption('learning');
  await page.locator('#library-progress-filter').selectOption('learning');
  await expect(page.locator('.library-card')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'About a Girl' })).toBeVisible();

  await page.getByRole('tab', { name: /Full songs/ }).click();
  await expect(page.getByRole('heading', { name: 'No full songs match.' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.locator('.library-card')).toHaveCount(26);
});

test('a solo can be added and remains a solo after editing', async ({ page }) => {
  await openApp(page, '/library');
  await page.getByRole('tab', { name: /Solos/ }).click();
  await page.getByRole('button', { name: 'Add music' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add music to your library' });
  await dialog.getByLabel('Title').fill('Local Test Solo');
  await dialog.getByLabel('Artist').fill('Local Test Artist');
  await dialog.getByLabel('Type').selectOption('solo');
  await dialog.getByLabel('YouTube lesson').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await dialog.getByRole('button', { name: 'Add to library' }).click();

  const row = page.locator('.library-row', { hasText: 'Local Test Solo' });
  await expect(row).toContainText('Solo');
  await page.getByRole('button', { name: 'Edit Local Test Solo' }).click();
  await expect(page.getByLabel('Local Test Solo type')).toHaveValue('solo');
  await page.getByLabel('Local Test Solo title').fill('Local Test Solo Revised');
  await row.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.library-row', { hasText: 'Local Test Solo Revised' })).toContainText('Solo');
});

test('08 — song progress is self-selected in its row and persists', async ({ page }) => {
  await openApp(page, '/library');
  await page.getByRole('tab', { name: /Full songs/ }).click();
  const row = page.locator('.library-row', { hasText: 'Song 2' });
  await expect(row).toContainText('Blur');
  await expect(row).toContainText('Full song');
  await expect(row.getByRole('link', { name: 'Open lesson for Song 2' })).toHaveAttribute('target', '_blank');
  await page.getByLabel('Song 2 progress').selectOption('full-song-75');
  await expect(row.getByRole('progressbar')).toHaveAttribute('aria-valuetext', 'Full song · 75% speed');
  await page.reload();
  await page.getByRole('tab', { name: /Full songs/ }).click();
  await expect(page.getByLabel('Song 2 progress')).toHaveValue('full-song-75');
});

test('10 — journal opens as a one-glance local practice dashboard', async ({ page }) => {
  await openApp(page, '/journal');

  // A browser with no history explains what will appear rather than showing six zeros.
  await expect(page.getByRole('heading', { name: 'Your playing, at a glance.' })).toBeVisible();
  const gettingStarted = page.getByRole('region', { name: 'Getting started' });
  await expect(gettingStarted.getByRole('heading', { name: 'This fills itself in as you play.' })).toBeVisible();
  await expect(gettingStarted.getByRole('link', { name: /Plan today’s session/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Practice overview' })).toHaveCount(0);

  await seedJournalEntry(page, { minutes: 20 });
  await openApp(page, '/journal');

  const overview = page.getByRole('region', { name: 'Practice overview' });
  await expect(overview.getByText('minutes practised')).toBeVisible();
  await expect(overview.getByText('day streak')).toBeVisible();
  await expect(overview.getByText('playing days')).toBeVisible();
  await expect(overview.getByText('riffs learned')).toBeVisible();
  await expect(overview.getByText('solos learned')).toBeVisible();
  await expect(overview.getByText('songs learned')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Getting started' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add manual practice' })).toHaveCount(0);
});

test('10b — today reflects practice history instead of a static plan screen', async ({ page }) => {
  await openApp(page, '/today');
  await expect(page.getByRole('heading', { name: 'Let’s pick up the guitar.' })).toBeVisible();

  await seedJournalEntry(page, { daysAgo: 1, minutes: 25 });
  await openApp(page, '/today');

  await expect(page.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
  await expect(page.getByText('One day down. Today makes it a run.')).toBeVisible();
  await expect(page.getByText('day run', { exact: true })).toBeVisible();
  await expect(page.getByText('min this week', { exact: true })).toBeVisible();
  // The seven-day strip reads out each day for assistive technology.
  await expect(page.getByText(/^Today: no practice$/)).toBeVisible();
});

test('11 — data export downloads a parseable versioned backup', async ({ page }) => {
  await openApp(page, '/settings');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download progress file' }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).not.toBeNull();
  const backup = JSON.parse(await readFile(path!, 'utf8')) as {
    format: string;
    schemaVersion: number;
    data: { libraryItems: unknown[]; routines: unknown[]; settings: { a4FrequencyHz: number } };
  };

  expect(download.suggestedFilename()).toMatch(/^fretline-backup-\d{4}-\d{2}-\d{2}\.json$/);
  expect(backup.format).toBe('fretline-backup');
  expect(backup.schemaVersion).toBeGreaterThanOrEqual(1);
  expect(backup.data.libraryItems).toHaveLength(66);
  expect(backup.data.routines.length).toBeGreaterThan(0);
  expect(backup.data.settings.a4FrequencyHz).toBe(440);
});

test('12 — local data can be cleared and restored from its export', async ({ page }) => {
  test.setTimeout(60_000);
  const title = 'Backup Round Trip Riff';
  await addLibraryRiff(page, title);
  await openApp(page, '/settings');

  const backupDownloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download progress file' }).click();
  const backupPath = await (await backupDownloadPromise).path();
  expect(backupPath).not.toBeNull();

  await page.getByRole('button', { name: 'Restart all progress' }).click();
  const clearReload = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Restart progress' }).click();
  await clearReload;
  await openApp(page, '/library');
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);

  await openApp(page, '/settings');
  await page.getByLabel('Choose progress file').setInputFiles(backupPath!);
  await expect(page.getByRole('dialog', { name: 'Restore this backup?' })).toBeVisible();
  const safetyDownload = page.waitForEvent('download');
  const restoreReload = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Download current data and restore' }).click();
  await safetyDownload;
  await restoreReload;

  await openApp(page, '/library');
  await expect(page.locator('.library-row', { hasText: title })).toBeVisible();
});
