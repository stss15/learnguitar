import { expect, test as base } from '@playwright/test';

interface AutomaticFixtures {
  consoleGuard: void;
}

export const test = base.extend<AutomaticFixtures>({
  consoleGuard: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(`console: ${message.text()}`);
      });
      page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

      await use();

      expect(errors, `Unexpected browser errors:\n${errors.join('\n')}`).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
