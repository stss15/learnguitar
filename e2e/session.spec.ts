import { expect, test } from './fixtures';
import { librarySeedItems } from '../src/data';
import { openApp, putActiveSessionOneSecondFromCompletion } from './helpers';

async function completeReflection(page: import('@playwright/test').Page): Promise<void> {
  await page.getByRole('group', { name: 'Focus' }).getByLabel('4 out of 5').check();
  await page.getByRole('group', { name: 'Enjoyment' }).getByLabel('5 out of 5').check();
  await page.getByRole('group', { name: 'Progress' }).getByLabel('4 out of 5').check();
}

async function startFifteenMinuteSession(page: import('@playwright/test').Page): Promise<void> {
  await openApp(page, '/today');
  await page.getByText('15', { exact: true }).click();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await expect(page.getByRole('heading', { name: 'Choose a warm-up' })).toBeVisible();
  await page.getByRole('button', { name: /1–2–3–4 spider reset/ }).click();
  await expect(page.getByRole('heading', { name: '1–2–3–4 spider reset' })).toBeVisible();
  await page.getByRole('button', { name: 'Begin warm-up' }).click();
  await expect(page.locator('.focus-header').getByText('Playing', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Metronome on' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Warm-up BPM')).toHaveValue('70');
}

test('09 — a timed routine advances its final second and saves to the journal', async ({ page }) => {
  await startFifteenMinuteSession(page);
  await page.getByRole('button', { name: /Pause · Space/ }).click();
  await expect(page.locator('.focus-header').getByText('Paused', { exact: true })).toBeVisible();
  await page.waitForTimeout(650);
  await putActiveSessionOneSecondFromCompletion(page);

  await page.reload();
  await expect(page.locator('.focus-header').getByText('Paused', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Resume · Space/ }).click();
  await expect(page.getByRole('heading', { name: 'How did that practice feel?' })).toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole('button', { name: 'Save reflection' })).toBeDisabled();
  await completeReflection(page);
  await page.getByLabel('Optional comment').fill('Keep the final call relaxed and even.');
  await page.getByRole('button', { name: 'Save reflection' }).click();
  await expect(page.getByRole('heading', { name: 'Practice complete.' })).toBeVisible();
  await page.getByRole('link', { name: 'View journal' }).click();
  await expect(page.getByRole('heading', { name: 'Your playing, at a glance.' })).toBeVisible();
  await expect(page.locator('.primary-stat')).toContainText('15');
  await expect(page.getByText('Keep the final call relaxed and even.')).toBeVisible();
  await expect(page.getByLabel('Focus: 4 out of 5')).toBeVisible();
});

test('13 — an active session is recovered paused after reload', async ({ page }) => {
  await startFifteenMinuteSession(page);
  await page.getByRole('button', { name: /Pause · Space/ }).click();
  await expect(page.locator('.focus-header').getByText('Paused', { exact: true })).toBeVisible();
  await page.waitForTimeout(650);

  await page.reload();
  await expect(page.locator('.focus-header').getByText('Paused', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '1–2–3–4 spider reset' })).toBeVisible();
  await page.getByRole('button', { name: /Resume · Space/ }).click();
  await expect(page.locator('.focus-header').getByText('Playing', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'End session' }).click();
  await completeReflection(page);
  await page.getByLabel('Optional comment').fill('Recovery path checked.');
  await page.getByRole('button', { name: 'Save and end' }).click();
  await expect(page.getByText('Session saved')).toBeVisible();
});

test('a scored practice round recovers paused and saves only observed partial attempts', async ({ page }) => {
  await openApp(page, '/practice');
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByLabel(/Synthetic input/).check();
  await page.getByRole('button', { name: /Start round/ }).click();
  await page.waitForFunction(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('fretline');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const count = await new Promise<number>((resolve, reject) => {
      const request = database.transaction('practiceRoundCheckpoints').objectStore('practiceRoundCheckpoints').count();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    database.close();
    return count === 1;
  });
  await page.getByRole('button', { name: 'End round' }).click();
  await expect(page.getByRole('heading', { name: 'Practice set complete.' })).toBeVisible();
  await page.getByRole('link', { name: 'Today' }).click();
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('fretline');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(['practiceRoundCheckpoints', 'exercises'], 'readwrite');
      const store = transaction.objectStore('practiceRoundCheckpoints');
      const exerciseRequest = transaction.objectStore('exercises').getAll();
      exerciseRequest.onerror = () => reject(exerciseRequest.error);
      exerciseRequest.onsuccess = () => {
        const exercise = exerciseRequest.result[0];
        store.put({
          id: 'active-practice-round', schemaVersion: 1,
          createdAt: '2026-08-01T10:00:00.000Z', updatedAt: '2026-08-01T10:00:23.000Z',
          status: 'paused', exercise, bpm: 60, notesPerBeat: 1, countInBeats: 4,
          plannedDurationSeconds: 60, remainingSeconds: 37, roundTarget: 1,
          completedRoundIds: [], startedAt: '2026-08-01T10:00:00.000Z',
          currentStepIndex: 2, inputMode: 'metronome-only', activityStarted: true,
          attempts: [{
          id: 'e2e-observed-attempt', expectedMidi: 57, detectedMidi: 57,
          pitchResult: 'correct', timingResult: 'on-time', timingDeltaMs: 10,
          confidence: 0.98, inputLevel: 0.4, occurredAtAudioTime: 4,
          }],
        });
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
  });

  await page.goto('/#/practice');
  await expect(page.getByRole('heading', { name: 'Round paused' })).toBeVisible();
  await expect(page.getByText('0:37', { exact: true })).toBeVisible();
  await expect(page.getByText('60 BPM', { exact: true })).toBeVisible();
  await expect(page.locator('.recovery-facts').getByText('Attempts saved').locator('..')).toContainText('1');
  await page.getByRole('button', { name: 'End and save partial' }).click();
  await expect(page.getByRole('heading', { name: 'Practice set complete.' })).toBeVisible();

  const persisted = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('fretline');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const transaction = database.transaction(['practiceRoundCheckpoints', 'rounds']);
    const checkpointCount = await new Promise<number>((resolve, reject) => {
      const request = transaction.objectStore('practiceRoundCheckpoints').count();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const rounds = await new Promise<Array<{ attempts: unknown[]; completedDurationSeconds?: number }>>((resolve, reject) => {
      const request = transaction.objectStore('rounds').getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    database.close();
    return { checkpointCount, round: rounds.find((round) => round.completedDurationSeconds === 23) };
  });
  expect(persisted.checkpointCount).toBe(0);
  expect(persisted.round?.attempts).toHaveLength(1);
  expect(persisted.round?.completedDurationSeconds).toBe(23);
});

test('guided Learn starts on the first played fallback note and returns the next choice automatically', async ({ page }) => {
  await openApp(page, '/today');
  await page.getByText('15', { exact: true }).click();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByText('Scale work · 5 min')).toBeVisible();
  await page.getByRole('button', { name: /Learn A minor pentatonic/ }).click();
  await page.getByRole('link', { name: /Open Learn/ }).click();
  await expect(page.getByRole('heading', { name: 'One clear note at a time.' })).toBeVisible();

  const manualNext = page.getByRole('button', { name: 'Manual next' });
  for (let safety = 0; safety < 30 && await manualNext.count(); safety += 1) {
    await manualNext.click();
  }
  await page.getByRole('button', { name: 'Complete exercise' }).click();

  await expect(page).toHaveURL(/#\/session\/session-/);
  await expect(page.getByText('Musical focus · 6 min')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Choose what to play' })).toBeVisible();
  const musicList = page.getByRole('region', { name: 'Music choices, scrollable' });
  await expect(musicList).toHaveAttribute('tabindex', '0');
  await expect(musicList.getByRole('button')).toHaveCount(librarySeedItems.length);
  await expect(musicList.getByRole('button', { name: /Song 2/ })).toBeVisible();
  await expect(musicList.getByRole('button', { name: /Smoke on the Water/ })).toBeVisible();
  await expect(musicList.getByRole('button', { name: /About a Girl/ })).toBeVisible();
});

test('closing call and repeat grows from one to two analysed notes', async ({ page }) => {
  await openApp(page, '/settings');
  await page.getByLabel('Enable synthetic-input shortcuts').check();
  await startFifteenMinuteSession(page);
  await page.getByRole('button', { name: /Pause · Space/ }).click();
  await page.waitForTimeout(650);
  await putActiveSessionOneSecondFromCompletion(page);
  await page.reload();

  await expect(page.getByLabel('Call and repeat exercise')).toBeVisible();
  await page.getByRole('button', { name: 'Synthetic match' }).click();
  await expect(page.getByText('1-note call matched. The next call adds one note.')).toBeVisible({ timeout: 8_000 });
  await page.getByRole('button', { name: /Add one note/ }).click();
  await page.getByRole('button', { name: 'Synthetic match' }).click();
  await expect(page.getByText('2-note call matched. The next call adds one note.')).toBeVisible({ timeout: 8_000 });

  await page.getByRole('button', { name: 'End session' }).click();
  await completeReflection(page);
  await page.getByRole('button', { name: 'Save and end' }).click();
  await expect(page.getByText('Session saved')).toBeVisible();
});
