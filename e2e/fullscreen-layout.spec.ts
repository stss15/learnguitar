import { expect, test } from './fixtures';
import { openApp, seedJournalEntry } from './helpers';

const routes = [
  '/today',
  '/learn',
  '/practice',
  '/ear-training',
  '/practice/tuner',
  '/practice/rhythm',
  '/library',
  '/journal',
  '/settings',
] as const;

const desktopViewports = [
  { width: 800, height: 450 },
  { width: 800, height: 831 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
] as const;

test('desktop routes never overflow sideways and keep vertical content reachable', async ({ page }) => {
  test.setTimeout(75_000);

  for (const viewport of desktopViewports) {
    await page.setViewportSize(viewport);

    for (const route of routes) {
      await openApp(page, route);
      const metrics = await page.evaluate(() => {
        const app = document.querySelector<HTMLElement>('.app-layout');
        const main = document.querySelector<HTMLElement>('.app-main');
        const routePage = document.querySelector<HTMLElement>('.page');
        return {
          body: [document.body.clientWidth, document.body.scrollWidth, document.body.clientHeight, document.body.scrollHeight],
          app: app ? [app.clientWidth, app.scrollWidth, app.clientHeight, app.scrollHeight] : null,
          main: main ? [main.clientWidth, main.scrollWidth, main.clientHeight, main.scrollHeight] : null,
          routePage: routePage ? [routePage.clientWidth, routePage.scrollWidth, routePage.clientHeight, routePage.scrollHeight] : null,
        };
      });

      expect(metrics.body, `${route} at ${viewport.width}×${viewport.height}`).toEqual([
        viewport.width,
        viewport.width,
        viewport.height,
        viewport.height,
      ]);
      expect(metrics.app?.[0]).toBe(metrics.app?.[1]);
      // Fractional grid widths can round the scroll box up by one CSS pixel.
      // Treat that as layout rounding, while still catching user-visible sideways overflow.
      expect((metrics.main?.[1] ?? 0) - (metrics.main?.[0] ?? 0)).toBeLessThanOrEqual(1);
      expect((metrics.routePage?.[1] ?? 0) - (metrics.routePage?.[0] ?? 0)).toBeLessThanOrEqual(1);
    }
  }
});

test('compact screens can reach the actions needed to practise', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 450 });
  const destinations = [
    ['/today', page.getByRole('button', { name: /Start practice/ })],
    ['/learn', page.getByRole('button', { name: 'Start listening' })],
    ['/practice', page.getByRole('button', { name: /Start round/ })],
    ['/ear-training', page.getByRole('button', { name: 'Play reference' })],
    ['/practice/tuner', page.getByRole('button', { name: /Start listening/ })],
    ['/practice/rhythm', page.getByRole('button', { name: 'Start rhythm warm-up' })],
  ] as const;

  for (const [route, control] of destinations) {
    await openApp(page, route);
    await control.scrollIntoViewIfNeeded();
    await expect(control, `${route} primary action`).toBeVisible();
    const box = await control.boundingBox();
    expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(451);
  }

  await openApp(page, '/today');
  const rows = await page.locator('.directed-plan-list li').evaluateAll((items) => items.map((item) => ({
    clientHeight: item.clientHeight,
    scrollHeight: item.scrollHeight,
    top: item.getBoundingClientRect().top,
    bottom: item.getBoundingClientRect().bottom,
  })));
  expect(rows.every((row) => row.clientHeight >= row.scrollHeight)).toBe(true);
  expect(rows.every((row, index) => index === 0 || row.top >= rows[index - 1].bottom)).toBe(true);
});

test('phone layout uses the pedalboard navigation without clipping the practice plan', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, '/today');

  await expect(page.getByRole('link', { name: 'Tune', exact: true })).toBeVisible();
  const start = page.getByRole('button', { name: /Start practice/ });
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeVisible();
  const panels = await page.locator('.today-director > div').evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
  expect(panels[1]).toBeGreaterThan(panels[0]);
  const metrics = await page.evaluate(() => ({
    body: [document.body.clientWidth, document.body.scrollWidth],
    main: [document.querySelector<HTMLElement>('.app-main')?.clientWidth, document.querySelector<HTMLElement>('.app-main')?.scrollWidth],
  }));
  expect(metrics.body[0]).toBe(metrics.body[1]);
  expect(metrics.main[0]).toBe(metrics.main[1]);
});

test('Learn and Ear Training give the live musical task more weight than setup', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });

  await openApp(page, '/learn');
  await expect(page.getByRole('combobox', { name: 'Exercise', exact: true })).toBeHidden();
  const learnTypeScale = await page.locator('.learn-page').evaluate((root) => ({
    heading: Number.parseFloat(getComputedStyle(root.querySelector('h1') as HTMLElement).fontSize),
    target: Number.parseFloat(getComputedStyle(root.querySelector('.target-note strong') as HTMLElement).fontSize),
  }));
  expect(learnTypeScale.target).toBeGreaterThan(learnTypeScale.heading * 2);
  await expect(page.getByRole('button', { name: 'Start listening' })).toBeVisible();

  await openApp(page, '/ear-training');
  await expect(page.getByLabel('Fret range')).toBeHidden();
  const modeSwitch = page.getByRole('group', { name: 'Ear training mode' });
  await expect(modeSwitch.getByRole('button', { name: 'Find the note' })).toHaveAttribute('aria-pressed', 'true');
  const earTypeScale = await page.locator('.ear-page').evaluate((root) => ({
    heading: Number.parseFloat(getComputedStyle(root.querySelector('h1') as HTMLElement).fontSize),
    prompt: Number.parseFloat(getComputedStyle(root.querySelector('.ear-cue h2') as HTMLElement).fontSize),
  }));
  expect(earTypeScale.prompt).toBeGreaterThan(earTypeScale.heading * 1.3);
  await expect(page.getByRole('img', { name: /Guitar fretboard/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Play reference' })).toBeVisible();
  await modeSwitch.getByRole('button', { name: 'Match the note' }).click();
  await expect(modeSwitch.getByRole('button', { name: 'Match the note' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('img', { name: /Guitar fretboard/ })).toBeVisible();
});

test('phone learning pages put the action before the instrument without sideways overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });

  await openApp(page, '/learn');
  const learnAction = await page.getByRole('button', { name: 'Start listening' }).boundingBox();
  const learnFretboard = await page.getByRole('img', { name: /Guitar fretboard/ }).boundingBox();
  expect(learnAction?.y ?? 0).toBeLessThan(learnFretboard?.y ?? 0);

  await openApp(page, '/ear-training');
  const earAction = await page.getByRole('button', { name: 'Play reference' }).boundingBox();
  const quietNeck = await page.locator('.ear-silent-neck').boundingBox();
  expect(earAction?.y ?? 0).toBeLessThan(quietNeck?.y ?? 0);

  const metrics = await page.evaluate(() => ({
    body: [document.body.clientWidth, document.body.scrollWidth],
    main: [document.querySelector<HTMLElement>('.app-main')?.clientWidth, document.querySelector<HTMLElement>('.app-main')?.scrollWidth],
  }));
  expect(metrics.body[0]).toBe(metrics.body[1]);
  expect(metrics.main[0]).toBe(metrics.main[1]);
});

test('long panes and tablature expose labelled keyboard scroll regions', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 831 });

  await openApp(page, '/learn');
  await expect(page.getByRole('region', { name: /Exercise tablature, horizontally scrollable/ })).toHaveAttribute('tabindex', '0');

  await openApp(page, '/library');
  await expect(page.getByRole('region', { name: 'Music library, scrollable' })).toHaveAttribute('tabindex', '0');

  await openApp(page, '/journal');
  // The dashboard only replaces the first-run panel once history exists.
  await seedJournalEntry(page);
  await expect(page.getByRole('region', { name: 'Practice overview' })).toBeVisible();

  await openApp(page, '/settings');
  await expect(page.getByRole('region', { name: 'Settings details' })).toHaveAttribute('tabindex', '0');
});

const sessionViewports = [
  { width: 390, height: 844 },
  { width: 800, height: 450 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
] as const;

/** The rail must be on screen and inside the viewport at whatever stage the session is showing. */
async function expectSessionRailInView(
  page: import('@playwright/test').Page,
  label: string,
): Promise<void> {
  const rail = page.locator('.focus-session-rail');
  await expect(rail, label).toBeVisible();
  const overflow = await page.evaluate(() => ({
    body: [document.body.clientWidth, document.body.scrollWidth],
    viewportHeight: window.innerHeight,
    session: (() => {
      const element = document.querySelector<HTMLElement>('.focus-session');
      return element ? [element.clientWidth, element.scrollWidth] : null;
    })(),
    railRight: document.querySelector<HTMLElement>('.focus-session-rail')?.getBoundingClientRect().right ?? 0,
    railBottom: document.querySelector<HTMLElement>('.focus-session-rail')?.getBoundingClientRect().bottom ?? 0,
    controlsBottom: document.querySelector<HTMLElement>('.focus-controls')?.getBoundingClientRect().bottom ?? 0,
  }));
  expect(overflow.body[0], label).toBe(overflow.body[1]);
  expect((overflow.session?.[1] ?? 0) - (overflow.session?.[0] ?? 0), label).toBeLessThanOrEqual(1);
  expect(overflow.railRight, label).toBeLessThanOrEqual(overflow.body[0] + 1);
  // Actually on screen, not merely rendered somewhere below the fold.
  expect(overflow.railBottom, `rail below the fold — ${label}`)
    .toBeLessThanOrEqual(overflow.viewportHeight + 1);
  expect(overflow.controlsBottom, `controls below the fold — ${label}`)
    .toBeLessThanOrEqual(overflow.viewportHeight + 1);
}

for (const viewport of sessionViewports) {
  const size = `${viewport.width}×${viewport.height}`;

  test(`guided session shows the block rail at every stage without sideways overflow at ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openApp(page, '/today');
    await page.getByText('15', { exact: true }).click();
    await page.getByRole('button', { name: 'Start practice' }).click();

    await expect(page.getByRole('heading', { name: 'Choose a warm-up' })).toBeVisible();
    await expectSessionRailInView(page, `choosing at ${size}`);

    await page.getByRole('button', { name: /1–2–3–4 spider reset/ }).click();
    await expect(page.getByRole('heading', { name: '1–2–3–4 spider reset' })).toBeVisible();
    await expectSessionRailInView(page, `ready at ${size}`);

    await page.getByRole('button', { name: 'Begin warm-up' }).click();
    await expect(page.locator('.focus-header').getByText('Playing', { exact: true })).toBeVisible();
    await expectSessionRailInView(page, `playing at ${size}`);
  });
}

test('the block rail marks finished blocks as done and the current one as current', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page, '/today');
  await page.getByText('15', { exact: true }).click();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await expect(page.getByRole('heading', { name: 'Choose a warm-up' })).toBeVisible();

  const railText = () => page.locator('.focus-session-rail figcaption').innerText();
  expect(await railText()).toMatch(/Warm-up[^.]*, current/);

  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('heading', { name: /Choose today’s scale work/ })).toBeVisible();
  const afterSkip = await railText();
  expect(afterSkip).toMatch(/Warm-up[^.]*, done/);
  expect(afterSkip).toMatch(/Scale work[^.]*, current/);
});

test('a numbered activity can be chosen with its number key', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page, '/today');
  await page.getByText('15', { exact: true }).click();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await expect(page.getByRole('heading', { name: 'Choose a warm-up' })).toBeVisible();
  await expect(page.getByText('to choose.')).toBeVisible();

  await page.keyboard.press('2');
  await expect(page.getByRole('heading', { name: 'One-note ear wake-up' })).toBeVisible();
});

test('the settings section index stays on screen and marks the section being read', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openApp(page, '/settings');

  const nav = page.locator('.settings-layout > nav');
  const current = page.locator('.settings-layout > nav button[aria-current="true"]');
  await expect(current).toHaveText('Audio input');

  const scroller = page.locator('.app-main');
  // Scroll to the section itself rather than a fixed offset, so the assertion
  // tracks the spy rather than the current height of the section above it.
  await page.evaluate(() => {
    const container = document.querySelector('.app-main') as HTMLElement;
    const section = document.getElementById('display-settings') as HTMLElement;
    container.scrollTop += section.getBoundingClientRect().top
      - container.getBoundingClientRect().top
      + 1;
  });
  await expect(current).toHaveText('Display');
  // Sticky: the index must still be within the scroll container's visible area.
  const stillVisible = await nav.evaluate((element) => {
    const container = document.querySelector('.app-main') as HTMLElement;
    return element.getBoundingClientRect().top >= container.getBoundingClientRect().top - 1;
  });
  expect(stillVisible).toBe(true);

  await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(current).toHaveText('About this setup');

  // The index is also a shortcut back up.
  await page.getByRole('button', { name: 'Audio input' }).click();
  await expect(current).toHaveText('Audio input');
});
