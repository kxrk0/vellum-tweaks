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
 *  that clicks would time out.
 *
 *  The flags go in UNCONDITIONALLY. Guarding on whether the overlay is on
 *  screen at this instant is a race: it mounts after the first paint, so the
 *  check can miss it and the reload never happens — the suite then fails three
 *  tests at once with "vlm-onboarding-overlay subtree intercepts pointer
 *  events", which reads like a layout bug and is not one. Writing two keys and
 *  reloading costs a second and cannot miss. */
async function readyWindow(app: ElectronApplication): Promise<Page> {
  const page = await appWindow(app);
  await page.waitForLoadState('domcontentloaded');
  // Two attempts, because one is not reliably enough on a profile that has
  // never been flagged: the app reads the flag in a lazy `useState` at mount,
  // and on a cold bundle the first reload can land before the write is what the
  // next mount sees. Observed — three tests failing together on the first run
  // after a rebuild and all seven passing on the next. The second pass costs a
  // second on the one run per profile that needs it, and nothing after.
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.evaluate(() => {
      localStorage.setItem('vellum.onboarding.complete', '1');
      localStorage.setItem('vellum.tour.completed', '1');
    });
    await page.reload();
    await page.waitForLoadState('domcontentloaded');
    if ((await page.locator('.vlm-onboarding-overlay').count()) === 0) break;
  }
  await expect(page.locator('.vlm-onboarding-overlay')).toHaveCount(0, { timeout: 10000 });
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
  // The dropdown renders rows (.vlm-slash-menu-item) with the /agent match
  // active. The class was .vlm-slash-row until the menu was restyled, and
  // this test went on asserting the old name for eleven days.
  await expect(page.locator('.vlm-slash-menu-item').first()).toBeVisible({ timeout: 10000 });
  await expect(page.locator('.vlm-slash-menu-item', { hasText: '/agent' }).first()).toBeVisible();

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

  // The toggle expands the rail, the rail renders a body, and the toggle
  // collapses it again. WHICH panel is in that body is the rail's business:
  // this assertion used to name the changes summary, which only held while
  // `git` happened to be the first tab. `inspect` became the first tab and the
  // rail started opening on an Inspect panel that matches neither selector.
  //
  // CI never saw it. With no workspace the rail body is the "open a folder"
  // note, which did match — so the assertion passed on the runner and failed on
  // any machine with a project bound, which is every machine that matters.
  await toggle.click();
  const rail = page.locator('.vlm-rail--open');
  await expect(rail).toBeVisible({ timeout: 10000 });
  await expect(rail.locator('.vlm-rail-body')).toBeVisible({ timeout: 10000 });
  await toggle.click();
  await expect(page.locator('.vlm-rail--open')).toHaveCount(0);

  await app.close();
});

/**
 * The rail's tab list is NOT asserted here, deliberately.
 *
 * This used to be `RAIL_TAB_COUNT = 6`, with a comment listing git, preview,
 * browser, terminal, files and editor. `browser` merged into `preview` on
 * 2026-08-31 and `files` was deleted on 2026-09-02, so the number had been
 * wrong for weeks and failed the moment the suite got far enough to run it. The
 * comment beside it even said the count should come from the tab list rather
 * than a literal — and then wrote a literal.
 *
 * A test about the MORPH should not also be a census of the tabs. What is
 * checked below is the behaviour: the strip has icons, the last one opens the
 * menu, the menu has items, and the icon column is gone afterwards. Adding or
 * removing a tab cannot break it, which is what was wanted in the first place.
 */
const MIN_RAIL_ICONS = 2; // at least one tab, plus the « expand button

/**
 * The overview menu is NOT a mirror of the icon strip, and asserting that it was
 * is what broke this test: `inspect` has a rail tab and no menu row, `editor`
 * has a tab only while a file is open and never a row, and the menu adds a row
 * per live terminal session that the strip has no icon for. The rows that are
 * always there are the three destinations the menu exists to offer — git,
 * browser, terminal — and that is the invariant worth holding.
 */
const RAIL_XMENU_DESTINATIONS = 3;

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

  // One icon per rail tab, plus the « expand button. The exact number belongs
  // to the rail, not to this test — see the note on MIN_RAIL_ICONS.
  const icons = strip.locator('.vlm-rail-icon');
  await expect
    .poll(() => icons.count(), { timeout: 10000 })
    .toBeGreaterThanOrEqual(MIN_RAIL_ICONS);
  const iconCount = await icons.count();

  // « opens the menu AND hides the icon column (the morph).
  await icons.last().click();
  const menu = page.locator('.vlm-rail-xmenu');
  await expect(menu).toBeVisible();
  expect(await menu.locator('.vlm-rail-xmenu-item').count()).toBeGreaterThanOrEqual(
    RAIL_XMENU_DESTINATIONS,
  );
  await expect(strip.locator('.vlm-rail-icon')).toHaveCount(0);

  // Escape morphs back to the icon column — to the SAME column, which is the
  // part worth asserting: the strip that comes back is the one that left.
  await page.keyboard.press('Escape');
  await expect(page.locator('.vlm-rail-xmenu')).toHaveCount(0);
  await expect(strip.locator('.vlm-rail-icon')).toHaveCount(iconCount);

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

  // Tabs: "+" opens a second shell, closing one disposes its pty. The tabs
  // are found by role, not class: they moved from a strip to a session
  // column (.vlm-terminal-tab became .vlm-term-session) and a class-named
  // test kept failing on the rename while the feature worked.
  const shells = page.getByRole('tablist', { name: 'Terminal' }).getByRole('tab');
  await page.locator('button[title="New terminal"]').click();
  await expect(shells).toHaveCount(2, { timeout: 10000 });
  await expect
    .poll(async () => (await listSessions()).filter((s) => !s.agent).length, { timeout: 10000 })
    .toBe(2);
  await shells.first().hover();
  await shells.first().getByTitle('Close').click();
  await expect(shells).toHaveCount(1);
  await expect
    .poll(async () => (await listSessions()).filter((s) => !s.agent).length, { timeout: 10000 })
    .toBe(1);

  await app.close();
});
