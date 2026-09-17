/**
 * Drive the LIVE dev renderer and photograph the update card in each state.
 *
 * Not a mock: this loads http://localhost:5173, the same bundle the Electron
 * window is showing, and flips the real updater store through the dev preview
 * hook. What lands in the PNG is the component.
 *
 * Usage: node scripts/shoot-update-card.mjs [outDir]
 */
import { chromium } from 'playwright';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const OUT = process.argv[2] ?? 'shots';
const BENCH = 'http://localhost:5173/preview.html?c=update';

// The repo's Playwright and the installed browser build can disagree; take the
// newest complete chromium rather than failing on a version number.
async function findChromium() {
  const root = path.join(
    process.env.LOCALAPPDATA ?? path.join(process.env.HOME ?? '', 'AppData', 'Local'),
    'ms-playwright'
  );
  const dirs = (await fs.readdir(root).catch(() => []))
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    const exe = path.join(root, d, 'chrome-win64', 'chrome.exe');
    if (await fs.access(exe).then(() => true, () => false)) return exe;
  }
  return undefined;
}

const executablePath = await findChromium();
await fs.mkdir(OUT, { recursive: true });

const browser = await chromium.launch(executablePath ? { executablePath } : {});
const page = await browser.newPage({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
});

const problems = [];
page.on('console', (m) => {
  if (m.type() === 'error') problems.push(m.text().slice(0, 140));
});
page.on('pageerror', (e) => problems.push(String(e.message).slice(0, 140)));

for (const [name, arg] of [
  ['available', null],
  ['downloading', 46],
  ['downloaded', null],
]) {
  const url = `${BENCH}&s=${name}` + (arg ? `&p=${arg}` : '');
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('.vlm-update-card', { timeout: 10_000 });
  await page.waitForTimeout(700);

  const card = page.locator('.vlm-update-card');
  await card.screenshot({ path: path.join(OUT, `card-${name}.png`) });
  await page.screenshot({ path: path.join(OUT, `page-${name}.png`) });

  // What the card claims, read back off the DOM rather than off the picture.
  const seen = await card.evaluate((el) => ({
    action: el.querySelector('.vlm-update-action')?.textContent?.trim(),
    disabled: el.querySelector('.vlm-update-action')?.disabled,
    status: el.querySelector('.vlm-update-status-text')?.textContent?.trim(),
    ringDone: el.querySelector('.vlm-update-ring')?.classList.contains('is-done'),
    selectable: getComputedStyle(el).userSelect !== 'none',
    // The tick must not inherit the ring's rotation.
    checkTransform: getComputedStyle(el.querySelector('.vlm-update-check svg')).transform,
  }));
  console.log(name.padEnd(12), JSON.stringify(seen));
}

await browser.close();
console.log(problems.length ? 'console errors: ' + problems.join(' | ') : 'no console errors');
