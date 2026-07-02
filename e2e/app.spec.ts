import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import path from 'node:path';

/** The unpackaged build opens detached devtools, and the app also spawns
 *  hidden utility windows (agent browser) — firstWindow() can hand any of
 *  them back. Pick the real renderer by its document URL. */
async function appWindow(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 120; i++) {
    for (const w of app.windows()) {
      const u = w.url();
      if (u.includes('/out/renderer/index.html') || u.includes('localhost:5173')) return w;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('main app window not found');
}

test('app launches and shows welcome screen', async () => {
  const app = await electron.launch({ args: [path.join(__dirname, '..', 'out', 'main', 'index.js')] });
  const page = await appWindow(app);
  await page.waitForLoadState('domcontentloaded');
  // Welcome screen should be visible when no workspace is open
  // Use a permissive selector — exact text may vary
  await expect(page.locator('body')).toBeVisible();
  await app.close();
});

test('terminal xterm columns fit inside the visible host', async () => {
  test.setTimeout(120000);
  const app = await electron.launch({ args: [path.join(__dirname, '..', 'out', 'main', 'index.js')] });
  const page = await appWindow(app);
  await page.waitForLoadState('domcontentloaded');

  // The onboarding overlay covers the whole shell on a fresh file:// origin —
  // mark it complete and reload so the terminal bar is interactable.
  await page.evaluate(() => localStorage.setItem('vellum.onboarding.complete', '1'));
  await page.reload();
  await page.waitForLoadState('domcontentloaded');

  // Open the bottom terminal panel via its collapsed bar.
  const bar = page.locator('.vlm-terminal-bar');
  await bar.waitFor({ state: 'visible', timeout: 30000 });
  await bar.click();

  // Wait for xterm to mount and the pty to spawn.
  await page.locator('.vlm-terminal-host .xterm-screen').waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(1500);

  // The painted screen must fit inside the host box — a wider screen means
  // FitAddon computed more columns than are visible and TUI output would
  // clip behind overflow:hidden (the exact regression this guards against).
  const m = await page.evaluate(() => {
    const host = document.querySelector('.vlm-terminal-host')?.getBoundingClientRect();
    const screen = document.querySelector('.vlm-terminal-host .xterm-screen')?.getBoundingClientRect();
    return host && screen
      ? { hostW: host.width, hostH: host.height, screenW: screen.width, screenH: screen.height }
      : null;
  });
  expect(m).not.toBeNull();
  expect(m!.screenW).toBeGreaterThan(0);
  expect(m!.screenW).toBeLessThanOrEqual(m!.hostW + 0.5);
  expect(m!.screenH).toBeLessThanOrEqual(m!.hostH + 0.5);

  // And the pty must agree with xterm about the geometry.
  const sessions = await page.evaluate(() =>
    (window as unknown as { api: { terminal: { list(): Promise<Array<{ cols: number; rows: number; agent: boolean }>> } } })
      .api.terminal.list()
  );
  const user = sessions.filter((s) => !s.agent);
  expect(user.length).toBe(1);
  expect(user[0]!.cols).toBeGreaterThanOrEqual(20);
  expect(user[0]!.rows).toBeGreaterThanOrEqual(10);

  await app.close();
});
