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

/** Launch env: VELLUM_E2E=1 bypasses the single-instance lock so the suite
 *  runs even while a developer instance of the app is open. */
const E2E_ENV = { ...process.env, VELLUM_E2E: '1' } as Record<string, string>;

/** appWindow + loaded, with the onboarding overlay dismissed — a fresh e2e
 *  profile boots into it and it intercepts EVERY pointer event, so any test
 *  that clicks would time out. Flags persist in the profile, so the reload
 *  branch runs once per fresh profile, not once per test. */
async function readyWindow(app: ElectronApplication): Promise<Page> {
  const page = await appWindow(app);
  await page.waitForLoadState('domcontentloaded');
  if (await page.locator('.vlm-onboarding-overlay').count()) {
    await page.evaluate(() => {
      localStorage.setItem('vellum.onboarding.complete', '1');
      localStorage.setItem('vellum.tour.completed', '1');
    });
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
  }
  return page;
}

test('app launches and shows welcome screen', async () => {
  // Same budget as the terminal test: the FIRST launch pays the cold-start
  // cost (shader/GPU cache, AV scan of the fresh out/ build) and can blow
  // the 30s default on a local machine while passing comfortably on CI.
  test.setTimeout(120000);
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js')],
    env: E2E_ENV,
  });
  const page = await readyWindow(app);
  // Welcome screen should be visible when no workspace is open
  // Use a permissive selector — exact text may vary
  await expect(page.locator('body')).toBeVisible();

  // Boot-completeness probe: projects handlers register near the END of the
  // main-process whenReady chain. If a subsystem threw mid-boot (e.g. a
  // native module ABI mismatch), the window still opens and the earlier
  // assertions pass — this invoke is what actually fails. Guards against
  // shipping a half-booted app.
  const projects = await page.evaluate(() =>
    (window as unknown as { api: { projects: { list(): Promise<unknown[]> } } }).api.projects.list()
  );
  expect(Array.isArray(projects)).toBe(true);

  await app.close();
});

test('vlm:fill-chat-input reaches the composer', async () => {
  // Regression guard for the composer event bus: 46+ call sites (slash
  // templates, Ctrl+P mentions, FilePeek, the diagnostics chip) dispatch
  // this event, and the listener silently vanished once already.
  test.setTimeout(120000);
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js')],
    env: E2E_ENV,
  });
  const page = await readyWindow(app);

  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent('vlm:fill-chat-input', { detail: { text: 'bus-smoke-probe' } })
    );
  });
  await expect(page.locator('[data-composer-input]')).toHaveValue(/bus-smoke-probe/, {
    timeout: 10000,
  });

  await app.close();
});

test('typing / in the composer opens the slash dropdown', async () => {
  // The slash surface is the app's command entry point (mode switching is
  // slash-only by user call) — its dropdown silently failing would strand
  // every mode/workflow command.
  test.setTimeout(120000);
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js')],
    env: E2E_ENV,
  });
  const page = await readyWindow(app);

  const composer = page.locator('[data-composer-input]');
  await composer.click();
  // Draft persistence survives across runs (shared userData) — start clean
  // or the keystrokes land inside a restored draft.
  await composer.fill('');
  await composer.pressSequentially('/age', { delay: 40 });
  // The dropdown renders rows (.vlm-slash-row) with the /agent match active.
  await expect(page.locator('.vlm-slash-row').first()).toBeVisible({ timeout: 10000 });
  await expect(page.locator('.vlm-slash-row', { hasText: '/agent' }).first()).toBeVisible();

  await app.close();
});

test('sidebar renders its section skeleton', async () => {
  // Hub sidebar smoke: the New Chat action and the Chats section label are
  // the two anchors every session starts from.
  test.setTimeout(120000);
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js')],
    env: E2E_ENV,
  });
  const page = await readyWindow(app);

  await expect(page.locator('.vlm-hub-sidebar-actions')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('.vlm-hub-section').first()).toBeVisible();

  await app.close();
});

test('right tool rail expands from the top bar toggle', async () => {
  // Agents Window smoke: the rail toggle in the top bar, the expanded
  // rail's tab strip, and collapse back down to the icon strip.
  test.setTimeout(120000);
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js')],
    env: E2E_ENV,
  });
  const page = await readyWindow(app);

  // The rail needs a workspace; without one it renders nothing and the
  // toggle is still present — assert the toggle exists either way. Select
  // by the aria-pressed attribute (locale-independent; only the rail
  // toggle in the top bar carries it).
  const toggle = page.locator('button[data-rail-toggle]');
  await expect(toggle).toBeVisible({ timeout: 10000 });

  // With a workspace open the toggle expands the rail and the git tab shows
  // either the changes summary or the clean-tree note. The e2e environment
  // may have no workspace — in that case the rail stays absent and the
  // click is still a no-crash smoke.
  await toggle.click();
  const rail = page.locator('.vlm-rail--open');
  if (await rail.count()) {
    await expect(rail).toBeVisible();
    await expect(
      page.locator('.vlm-changes-summary, .vlm-rail-empty').first()
    ).toBeVisible({ timeout: 10000 });
    await toggle.click();
    await expect(page.locator('.vlm-rail--open')).toHaveCount(0);
  }

  await app.close();
});

/** Rail tabs in HubRightRail: git, preview, browser, terminal, files, editor. */
const RAIL_TAB_COUNT = 6;

test('collapsed rail strip morphs into the overview menu', async () => {
  // The « button replaces the icon column with the labeled overview menu in
  // place (Cursor register); Escape morphs it back. Structural selectors
  // only — labels are localized.
  test.setTimeout(120000);
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js')],
    env: E2E_ENV,
  });
  const page = await readyWindow(app);

  // Persisted layout may boot the rail open — collapse it first via the
  // tab strip's last button (the collapse chevron).
  const openRail = page.locator('.vlm-rail--open');
  if (await openRail.count()) {
    await openRail.locator('.vlm-rail-tabs button').last().click();
  }
  const strip = page.locator('.vlm-rail--collapsed');
  await expect(strip).toBeVisible({ timeout: 10000 });

  // One icon per rail tab (git, preview, browser, terminal, files, editor)
  // plus the « expand button. Asserted against the tab list rather than a
  // literal so adding a tab does not fail a test about the morph.
  const icons = strip.locator('.vlm-rail-icon');
  await expect(icons).toHaveCount(RAIL_TAB_COUNT + 1);

  // « opens the menu AND hides the icon column (the morph).
  await icons.last().click();
  const menu = page.locator('.vlm-rail-xmenu');
  await expect(menu).toBeVisible();
  expect(await menu.locator('.vlm-rail-xmenu-item').count()).toBeGreaterThanOrEqual(5);
  await expect(strip.locator('.vlm-rail-icon')).toHaveCount(0);

  // Escape morphs back to the icon column.
  await page.keyboard.press('Escape');
  await expect(page.locator('.vlm-rail-xmenu')).toHaveCount(0);
  await expect(strip.locator('.vlm-rail-icon')).toHaveCount(RAIL_TAB_COUNT + 1);

  await app.close();
});

test('terminal xterm columns fit inside the visible host', async () => {
  test.setTimeout(120000);
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js')],
    env: E2E_ENV,
  });
  const page = await readyWindow(app);

  // The onboarding overlay covers the whole shell on a fresh file:// origin —
  // mark it complete and reload so the terminal bar is interactable. Pin the
  // locale too: the suite asserts against English titles and the app follows
  // the OS language by default.
  await page.evaluate(() => {
    localStorage.setItem('vellum.onboarding.complete', '1');
    localStorage.setItem('vellum.locale', 'en');
  });
  await page.reload();
  await page.waitForLoadState('domcontentloaded');

  // A first-boot changelog dialog can sit over the shell — it appears async
  // (after the changelog loads), so wait for it briefly and dismiss it; if it
  // never shows, fall through after the timeout.
  await page
    .locator('.vlm-changelog-close')
    .click({ timeout: 7000 })
    .catch(() => {
      /* no changelog modal this boot */
    });

  // Open the terminal panel — the collapsed bottom bar is gone (menu-bar
  // layout wave); the toggle is the Ctrl+` shortcut.
  await page.keyboard.press('Control+`');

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
  const listSessions = () =>
    page.evaluate(() =>
      (window as unknown as { api: { terminal: { list(): Promise<Array<{ cols: number; rows: number; agent: boolean }>> } } })
        .api.terminal.list()
    );
  const user = (await listSessions()).filter((s) => !s.agent);
  expect(user.length).toBe(1);
  expect(user[0]!.cols).toBeGreaterThanOrEqual(20);
  expect(user[0]!.rows).toBeGreaterThanOrEqual(10);

  // Tabs: "+" opens a second shell, closing one disposes its pty.
  await page.locator('button[title="New terminal"]').click();
  await expect(page.locator('.vlm-terminal-tab')).toHaveCount(2, { timeout: 10000 });
  await expect
    .poll(async () => (await listSessions()).filter((s) => !s.agent).length, { timeout: 10000 })
    .toBe(2);
  await page.locator('.vlm-terminal-tab').first().hover();
  await page.locator('.vlm-terminal-tab').first().locator('.vlm-terminal-tab-close').click();
  await expect(page.locator('.vlm-terminal-tab')).toHaveCount(1);
  await expect
    .poll(async () => (await listSessions()).filter((s) => !s.agent).length, { timeout: 10000 })
    .toBe(1);

  await app.close();
});
