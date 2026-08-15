import { expect, test } from './fixtures';
import { enableSyntheticPractice, openApp } from './helpers';

// Browser audio workers contend for realtime resources when several synthetic
// journeys run in parallel. Keep this file serial while the rest of E2E stays parallel.
test.describe.configure({ mode: 'serial' });

test('01 — tuner processes a development-mode guitar note', async ({ page }) => {
  await openApp(page, '/practice/tuner');
  await expect(page.getByRole('heading', { name: 'Settle the strings.' })).toBeVisible();
  await page.getByRole('button', { name: /String 5, A2/ }).click();
  await page.getByText('Audio debug · development only').click();
  await page.getByRole('button', { name: 'Feed synthetic A2' }).click();

  await expect(page.locator('.tuner-note')).toHaveText('A2', { timeout: 12_000 });
  await expect(page.locator('.frequency')).toHaveText(/110\.0\d Hz/);
  await expect(page.getByRole('meter', { name: /cents/ })).toHaveAttribute('aria-valuenow', /^-?[0-5]$/);
  await expect(page.locator('.tuner-bench')).toHaveClass(/in-tune/);
});

test('tuner can hide the meter for an ear-first open-string check', async ({ page }) => {
  await openApp(page, '/practice/tuner');
  await page.getByRole('button', { name: /String 5, A2/ }).click();
  await page.getByLabel('Show meter while listening').uncheck();
  await expect(page.getByText('Meter hidden')).toBeVisible();

  await page.getByText('Audio debug · development only').click();
  await page.getByRole('button', { name: 'Feed synthetic A2' }).click();
  await page.getByRole('button', { name: 'Check this string' }).click();

  await expect(page.getByRole('meter', { name: /cents from A2/ })).toBeVisible();
  await expect(page.locator('.tuner-bench')).toHaveClass(/in-tune/, { timeout: 12_000 });
  await page.getByRole('button', { name: 'Hide result and listen again' }).click();
  await expect(page.getByText('Meter hidden')).toBeVisible();
});

test('02 — A minor pentatonic can be learned note by note', async ({ page }) => {
  await openApp(page, '/learn');
  await page.getByText('Exercise setup', { exact: true }).click();
  await page.getByLabel('Direction').selectOption('ascending');

  await expect(page.getByRole('heading', { name: /A Minor pentatonic · Position 1/i })).toBeVisible();
  await expect(page.getByText('Step 1 of 12', { exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: /Guitar fretboard/ })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Exercise tablature' })).toBeVisible();

  await page.getByRole('button', { name: 'Replay target' }).click();
  for (let step = 2; step <= 12; step += 1) {
    await page.getByRole('button', { name: 'Manual next' }).click();
    await expect(page.getByText(`Step ${step} of 12`, { exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Complete exercise' }).click();
  await expect(page.getByText('Pattern complete with manual fallback')).toBeVisible();

  await page.getByRole('button', { name: 'Previous note' }).click();
  await expect(page.getByText('Step 11 of 12', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Restart' }).click();
  await expect(page.getByText('Step 1 of 12', { exact: true })).toBeVisible();

  await page.getByText('Hear the full pattern', { exact: true }).click();
  await page.getByRole('button', { name: 'Play demonstration' }).click();
  await expect(page.getByRole('button', { name: 'Stop demonstration' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop demonstration' }).click();
});

test('03 — one-minute synthetic practice round produces a scored summary', async ({ page }) => {
  await openApp(page, '/practice');
  await enableSyntheticPractice(page);
  await page.getByRole('button', { name: /Start round/ }).click();

  await expect(page.getByRole('heading', { name: /^(Round 1|Practice set) complete\.$/ })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Combined result')).toBeVisible();
  await expect(page.locator('.result-score strong')).toContainText('%');
  await expect(page.getByText('Correct / wrong / missed')).toBeVisible();
  await expect(page.getByText('Average timing offset')).toBeVisible();
});

test('04 — five accelerated synthetic rounds reach a set summary', async ({ page }) => {
  test.setTimeout(60_000);
  await openApp(page, '/practice');
  await page.getByText('Five rounds', { exact: true }).click();
  await enableSyntheticPractice(page);
  await page.getByRole('button', { name: /Start round/ }).click();

  for (let round = 1; round <= 4; round += 1) {
    await expect(page.getByRole('heading', { name: `Round ${round} complete.` })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: `Start round ${round + 1}` }).click();
    await expect(page.getByText('Synthetic input · accelerated development run')).toBeVisible();
  }

  await expect(page.getByRole('heading', { name: 'Practice set complete.' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Session average')).toBeVisible();
  await expect(page.locator('.round-list li')).toHaveCount(5);
  await expect(page.getByText(/Try|Repeat|Open Learn/)).toBeVisible();
});

test('05 — ear training accepts a correct synthetic note and records the attempt', async ({ page }) => {
  await page.addInitScript(() => {
    let call = 0;
    const values = [0.2, 0]; // String 5, open A2.
    Math.random = () => values[call++ % values.length];
  });
  await openApp(page, '/ear-training');
  await expect(page.getByRole('heading', { name: 'Hear it. Then find it.' })).toBeVisible();
  await expect(page.getByRole('img', { name: /Guitar fretboard/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Test correct note' }).click();

  await expect(page.getByText(/^Correct ·/)).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole('img', { name: /Guitar fretboard/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Session so far' })).toBeVisible();
  await expect(page.locator('.ear-session-count')).toContainText('1/1');
  await expect(page.getByText('Found by playing').locator('..')).toContainText('1');
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(page.getByText('Choose Play reference when you are ready')).toBeVisible();
});

test('guided ear training keeps asking questions until its timed block ends', async ({ page }) => {
  await page.addInitScript(() => {
    let call = 0;
    const values = [0.2, 0]; // Repeat a stable A2 while testing question count.
    Math.random = () => values[call++ % values.length];
  });
  await openApp(page, '/today');
  await page.getByText('15', { exact: true }).click();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await page.getByRole('button', { name: /One-note ear wake-up/ }).click();
  await page.getByRole('link', { name: /Open Ear Training/ }).click();

  for (let question = 1; question <= 3; question += 1) {
    await page.getByRole('button', { name: 'Test correct note' }).click();
    await expect(page.getByText(/^Correct ·/)).toBeVisible({ timeout: 12_000 });
    await expect(page.locator('.ear-session-count')).toContainText(`${question}/${question}`);
    if (question < 3) await page.getByRole('button', { name: 'Next question' }).click();
  }

  const activeBlock = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('fretline');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const session = await new Promise<{ activeBlockIndex: number; completedBlocks: Array<{ phase?: string }> } | undefined>((resolve, reject) => {
      const request = database.transaction('activeSessions').objectStore('activeSessions').getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result[0]);
    });
    database.close();
    return session ? { index: session.activeBlockIndex, phase: session.completedBlocks[session.activeBlockIndex]?.phase } : undefined;
  });
  expect(activeBlock).toEqual({ index: 0, phase: 'active' });
  await expect(page).toHaveURL(/#\/ear-training$/);
  await expect(page.getByRole('button', { name: 'Next question' })).toBeVisible();
});

test('guided ear training shows its clock and returns when the timed block ends', async ({ page }) => {
  await openApp(page, '/today');
  await page.clock.install();
  await page.getByText('15', { exact: true }).click();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await page.getByRole('button', { name: /One-note ear wake-up/ }).click();
  await page.getByRole('link', { name: /Open Ear Training/ }).click();

  await expect(page.getByRole('timer', { name: 'Guided ear training timer' })).toBeVisible();
  await page.clock.fastForward(15 * 60 * 1000);

  await expect(page).toHaveURL(/#\/session\/session-/);
  await expect(page.getByRole('heading', { name: 'Choose today’s scale work' })).toBeVisible();
});
