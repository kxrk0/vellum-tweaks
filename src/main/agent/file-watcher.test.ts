import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { FileStateTracker } from './file-state-tracker';
import { FileStateWatcher } from './file-watcher';

const DEBOUNCE_MS = 150;

/**
 * Wait `ms` of real time. Used because chokidar's filesystem event emission
 * is inherently async and not under our control — vi.useFakeTimers() would
 * also freeze chokidar's internal debounce/awaitWriteFinish timers and the
 * tests would hang.
 */
function realWait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Wait until `done()` holds, or fail after `limitMs`.
 *
 * The positive assertions here used to sleep a computed number of
 * milliseconds — awaitWriteFinish + debounce + slack — and then assert. That
 * is a guess at how long a busy machine takes, and under a full parallel
 * suite it was wrong often enough to fail roughly one run in six while
 * passing every time in isolation. Waiting for the CONDITION costs the same
 * when things are fast and does not break when they are slow; the limit is
 * only there so a genuine regression fails instead of hanging.
 *
 * The NEGATIVE assertions keep their sleeps, and should: proving something
 * did not happen means giving it the time in which it would have.
 */
async function waitFor(done: () => boolean, limitMs = 5000): Promise<void> {
  const deadline = Date.now() + limitMs;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`condition still false after ${limitMs}ms`);
    await realWait(20);
  }
}

describe('FileStateWatcher', () => {
  let tmpDir: string;
  let tracker: FileStateTracker;
  let watcher: FileStateWatcher;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fsw-test-'));
    tracker = new FileStateTracker();
    watcher = new FileStateWatcher(tracker);
  });

  afterEach(async () => {
    watcher.dispose();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('fires onChange and marks the tracker stale when a tracked file mutates', async () => {
    const filePath = path.join(tmpDir, 'tracked.txt');
    await fs.writeFile(filePath, 'v1', 'utf-8');
    tracker.recordRead(path.normalize(filePath), 'v1');

    const seen: string[] = [];
    watcher.onChange((p) => seen.push(p));

    watcher.start(tmpDir);
    await watcher.ready();

    await fs.writeFile(filePath, 'v2', 'utf-8');
    await waitFor(() => seen.length > 0);

    expect(seen).toContain(path.normalize(filePath));
    expect(tracker.hasChangedSince(path.normalize(filePath), 'v1')).toBe(true);
  });

  it('does not fire for files the tracker has never seen', async () => {
    const untracked = path.join(tmpDir, 'untracked.txt');
    const fired = vi.fn();
    watcher.onChange(fired);
    watcher.start(tmpDir);
    await watcher.ready();

    await fs.writeFile(untracked, 'data', 'utf-8');
    await realWait(80 + DEBOUNCE_MS + 200);

    expect(fired).not.toHaveBeenCalled();
  });

  it('coalesces multiple rapid writes into a single onChange call', async () => {
    const filePath = path.join(tmpDir, 'rapid.txt');
    await fs.writeFile(filePath, 'a', 'utf-8');
    tracker.recordRead(path.normalize(filePath), 'a');

    const fired = vi.fn();
    watcher.onChange(fired);
    watcher.start(tmpDir);
    await watcher.ready();

    // Three writes in rapid succession — debounce + awaitWriteFinish should
    // collapse to a single event.
    await fs.writeFile(filePath, 'b', 'utf-8');
    await fs.writeFile(filePath, 'c', 'utf-8');
    await fs.writeFile(filePath, 'd', 'utf-8');
    // Wait for the first, then give a second one room to arrive: what is
    // under test is that three writes collapse into ONE call.
    await waitFor(() => fired.mock.calls.length > 0);
    await realWait(DEBOUNCE_MS + 150);

    expect(fired).toHaveBeenCalledTimes(1);
  });

  it('treats deletion as a change for tracked files', async () => {
    const filePath = path.join(tmpDir, 'doomed.txt');
    await fs.writeFile(filePath, 'bye', 'utf-8');
    tracker.recordRead(path.normalize(filePath), 'bye');

    const seen: string[] = [];
    watcher.onChange((p) => seen.push(p));
    watcher.start(tmpDir);
    await watcher.ready();

    await fs.unlink(filePath);
    await waitFor(() => seen.length > 0);

    expect(seen).toContain(path.normalize(filePath));
  });

  it('ignores .git and node_modules folders', async () => {
    await fs.mkdir(path.join(tmpDir, '.git'), { recursive: true });
    await fs.mkdir(path.join(tmpDir, 'node_modules'), { recursive: true });

    const gitFile = path.join(tmpDir, '.git', 'HEAD');
    const nmFile = path.join(tmpDir, 'node_modules', 'pkg.js');
    // Record them as known so the watcher CAN'T claim they're filtered by
    // the known-paths check. Filtering must come from the ignore patterns.
    tracker.recordRead(path.normalize(gitFile), 'a');
    tracker.recordRead(path.normalize(nmFile), 'b');

    const fired = vi.fn();
    watcher.onChange(fired);
    watcher.start(tmpDir);
    await watcher.ready();

    await fs.writeFile(gitFile, 'ignored-1', 'utf-8');
    await fs.writeFile(nmFile, 'ignored-2', 'utf-8');
    await realWait(80 + DEBOUNCE_MS + 250);

    expect(fired).not.toHaveBeenCalled();
  });

  it('stop() cancels pending debounce timers and closes the watcher', async () => {
    const filePath = path.join(tmpDir, 'cancel.txt');
    await fs.writeFile(filePath, 'init', 'utf-8');
    tracker.recordRead(path.normalize(filePath), 'init');

    const fired = vi.fn();
    watcher.onChange(fired);
    watcher.start(tmpDir);
    await watcher.ready();

    await fs.writeFile(filePath, 'mid', 'utf-8');
    // Stop before the debounce fires.
    await realWait(40);
    watcher.stop();

    // Wait past where the debounce would have fired.
    await realWait(DEBOUNCE_MS + 200);

    expect(fired).not.toHaveBeenCalled();
  });
});
