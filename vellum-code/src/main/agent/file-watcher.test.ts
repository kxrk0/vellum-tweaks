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
    await realWait(120); // let chokidar's initial scan settle

    await fs.writeFile(filePath, 'v2', 'utf-8');
    // chokidar awaitWriteFinish (80ms) + watcher debounce (150ms) + small slack.
    await realWait(80 + DEBOUNCE_MS + 200);

    expect(seen).toContain(path.normalize(filePath));
    expect(tracker.hasChangedSince(path.normalize(filePath), 'v1')).toBe(true);
  });

  it('does not fire for files the tracker has never seen', async () => {
    const untracked = path.join(tmpDir, 'untracked.txt');
    const fired = vi.fn();
    watcher.onChange(fired);
    watcher.start(tmpDir);
    await realWait(120);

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
    await realWait(120);

    // Three writes in rapid succession — debounce + awaitWriteFinish should
    // collapse to a single event.
    await fs.writeFile(filePath, 'b', 'utf-8');
    await fs.writeFile(filePath, 'c', 'utf-8');
    await fs.writeFile(filePath, 'd', 'utf-8');
    await realWait(80 + DEBOUNCE_MS + 250);

    expect(fired).toHaveBeenCalledTimes(1);
  });

  it('treats deletion as a change for tracked files', async () => {
    const filePath = path.join(tmpDir, 'doomed.txt');
    await fs.writeFile(filePath, 'bye', 'utf-8');
    tracker.recordRead(path.normalize(filePath), 'bye');

    const seen: string[] = [];
    watcher.onChange((p) => seen.push(p));
    watcher.start(tmpDir);
    await realWait(120);

    await fs.unlink(filePath);
    await realWait(80 + DEBOUNCE_MS + 200);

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
    await realWait(120);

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
    await realWait(120);

    await fs.writeFile(filePath, 'mid', 'utf-8');
    // Stop before the debounce fires.
    await realWait(40);
    watcher.stop();

    // Wait past where the debounce would have fired.
    await realWait(DEBOUNCE_MS + 200);

    expect(fired).not.toHaveBeenCalled();
  });
});
