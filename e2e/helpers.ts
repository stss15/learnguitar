import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect } from './fixtures';

export async function openApp(page: Page, route = '/today'): Promise<void> {
  await page.goto(`/#${route}`);
  await expect(page.locator('#main-content')).toBeVisible();
  await expect(page.locator('.startup-state, .route-loading')).toHaveCount(0);
}

export async function expectNoWcagViolations(page: Page): Promise<void> {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  const summary = result.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.flatMap((node) => node.target),
  }));
  expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
}

export async function enableSyntheticPractice(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByLabel(/Synthetic input/).check();
}

export async function tabTo(page: Page, name: string, limit = 30): Promise<void> {
  for (let index = 0; index < limit; index += 1) {
    await page.keyboard.press('Tab');
    const focused = page.locator(':focus');
    const accessibleText = await focused.evaluate((element) =>
      [element.getAttribute('aria-label'), element.textContent]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    );
    if (accessibleText === name || accessibleText.startsWith(`${name} `)) return;
  }
  throw new Error(`Could not reach “${name}” with ${limit} Tab presses`);
}

export async function addLibraryRiff(page: Page, title: string): Promise<void> {
  await openApp(page, '/library');
  await page.getByRole('button', { name: 'Add music' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add music to your library' });
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByLabel('Artist').fill('Local Test Artist');
  await dialog.getByLabel('Type').selectOption('riff');
  await dialog.getByLabel('YouTube lesson').fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await dialog.getByRole('button', { name: 'Add to library' }).click();
  await expect(page.getByText(`${title} added`)).toBeVisible();
}

/**
 * Writes a completed journal entry straight to storage so pages that only
 * render history — the journal dashboard, Today's week strip — can be checked
 * without playing a full guided session first.
 *
 * Reloads afterwards: the write goes through raw IndexedDB, which Dexie's live
 * queries do not observe, so an open page would keep showing its stale read.
 */
export async function seedJournalEntry(
  page: Page,
  { daysAgo = 0, minutes = 20 }: { daysAgo?: number; minutes?: number } = {},
): Promise<void> {
  await page.evaluate(async ({ daysAgo, minutes }) => {
    const day = new Date();
    day.setDate(day.getDate() - daysAgo);
    const date = [
      day.getFullYear(),
      String(day.getMonth() + 1).padStart(2, '0'),
      String(day.getDate()).padStart(2, '0'),
    ].join('-');

    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('fretline');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('journalEntries', 'readwrite');
      transaction.objectStore('journalEntries').put({
        id: `e2e-journal-${date}-${minutes}`,
        date,
        startedAt: `${date}T18:00:00.000Z`,
        endedAt: `${date}T18:${String(minutes).padStart(2, '0')}:00.000Z`,
        totalDurationMinutes: minutes,
        completedBlocks: [],
        exerciseIds: [],
        rounds: [],
        riffIds: [],
        songIds: [],
        source: 'session',
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  }, { daysAgo, minutes });

  await page.reload();
  await expect(page.locator('#main-content')).toBeVisible();
  await expect(page.locator('.startup-state, .route-loading')).toHaveCount(0);
}

export async function putActiveSessionOneSecondFromCompletion(page: Page): Promise<void> {
  await page.evaluate(async () => {
    interface StoredBlock {
      plannedSeconds: number;
      completedSeconds: number;
      phase?: string;
      selectedActivity?: Record<string, unknown>;
      [key: string]: unknown;
    }
    interface StoredSession {
      id: string;
      plannedDurationMinutes: number;
      elapsedSeconds: number;
      activeBlockIndex: number;
      status: string;
      completedBlocks: StoredBlock[];
      [key: string]: unknown;
    }

    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('fretline');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('activeSessions', 'readwrite');
      const store = transaction.objectStore('activeSessions');
      const request = store.getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const session = request.result[0] as StoredSession | undefined;
        if (!session) {
          reject(new Error('No active session checkpoint found'));
          return;
        }
        const finalIndex = session.completedBlocks.length - 1;
        session.status = 'active';
        session.elapsedSeconds = session.plannedDurationMinutes * 60 - 1;
        session.activeBlockIndex = finalIndex;
        session.completedBlocks = session.completedBlocks.map((block, index) => ({
          ...block,
          phase: index === finalIndex ? 'active' : 'complete',
          completedSeconds:
            index === finalIndex
              ? Math.max(0, block.plannedSeconds - 1)
              : block.plannedSeconds,
          ...(index === finalIndex ? {
            activeStartedAt: new Date().toISOString(),
            activityIds: ['e2e-closing-call'],
            selectedActivity: {
              id: 'e2e-closing-call',
              kind: 'ear-call-repeat',
              title: 'Three-note call and response',
              description: 'A short final ear recall.',
              setupInstruction: 'Listen once, then prepare to play the notes back.',
              activeInstruction: 'Play the three-note call back from memory.',
            },
          } : {}),
        }));
        store.put(session);
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  });
}
