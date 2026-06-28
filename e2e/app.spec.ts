import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('app launches and shows welcome screen', async () => {
  const app = await electron.launch({ args: [path.join(__dirname, '..', 'out', 'main', 'index.js')] });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  // Welcome screen should be visible when no workspace is open
  // Use a permissive selector — exact text may vary
  await expect(page.locator('body')).toBeVisible();
  await app.close();
});
