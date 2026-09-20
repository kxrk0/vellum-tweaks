import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { readFileTool } from './file-ops';
import { WorkspaceService } from '../workspace/service';
import { FileStateTracker } from '../agent/file-state-tracker';
import { MAX_ECHOES } from './unchanged-read';
import type { ToolContext } from './types';

/**
 * `read_file` consulting what the model already holds.
 *
 * The decision is unit-tested in `unchanged-read.test.ts`; this is the other
 * half, and the half that was missing when the same mistake was made a commit
 * earlier — a suite can prove a rule is right and prove nothing about whether
 * anything applies it. Every assertion here drives the real tool against a
 * real `FileStateTracker` and a real file on disk.
 */

const numbered = (n: number): string =>
  Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');

describe('a re-read of a file the model still holds', () => {
  let dir: string;
  let ws: WorkspaceService;
  let tracker: FileStateTracker;
  let ctx: ToolContext;

  const read = (input: Record<string, unknown>): Promise<{ content: string }> =>
    readFileTool.execute({ path: 'app.ts', ...input }, ctx) as Promise<{ content: string }>;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-reread-'));
    ws = new WorkspaceService();
    ws.setRoot(dir);
    tracker = new FileStateTracker();
    ctx = {
      workspace: ws,
      fileStateTracker: tracker,
      signal: new AbortController().signal,
      mainWindow: null,
    } as unknown as ToolContext;
    await fs.writeFile(path.join(dir, 'app.ts'), numbered(120), 'utf-8');
  });

  afterEach(async () => {
    tracker.clear();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('sends the file the first time and a notice the second', async () => {
    const first = await read({});
    expect(first.content).toContain('line 120');

    const second = await read({});
    expect(second.content).not.toContain('line 120');
    expect(second.content).toMatch(/unchanged/i);
    expect(second.content.length).toBeLessThan(first.content.length / 2);
  });

  it('sends the file again once it has actually changed', async () => {
    await read({});
    await read({});
    await fs.writeFile(path.join(dir, 'app.ts'), numbered(130), 'utf-8');
    const after = await read({});
    expect(after.content).toContain('line 130');
  });

  it('honours an explicit range, and does not invite one', async () => {
    await read({});
    const notice = await read({});
    expect(notice.content).toMatch(/unchanged/i);
    // The exit is real through the tool, not only in the pure helper.
    const forced = await read({ start_line: 1, end_line: 120 });
    expect(forced.content).toContain('line 120');
    // And the notice does not name it. Measured over six runs of one
    // three-part task, the sentence that did was answered by a ranged
    // re-read of the same path 8 times in 16 notices; without it, 8 in 37.
    expect(notice.content, 'the notice hands back the bypass').not.toMatch(
      /start_line|end_line/
    );
  });

  it('stops talking and sends the file once the notice has not landed', async () => {
    await read({});
    for (let i = 0; i < MAX_ECHOES; i++) {
      expect((await read({})).content).toMatch(/unchanged/i);
    }
    expect((await read({})).content).toContain('line 120');
  });

  it('does not count a delivery as a change, so it settles instead of alternating', async () => {
    await read({});
    for (let i = 0; i < MAX_ECHOES; i++) await read({});
    // The give-up delivery re-records the same content; if that reset the
    // counter, every fourth read would be a body and the three before it
    // notices, forever.
    expect((await read({})).content).toContain('line 120');
    expect((await read({})).content).toContain('line 120');
  });

  it('sends the file when the Compactor took the body away', async () => {
    await read({});
    tracker.forgetRead(path.join(dir, 'app.ts'));
    expect((await read({})).content).toContain('line 120');
  });

  it('sends the file when a snapshot restore marked it stale', async () => {
    await read({});
    tracker.markAllStale();
    expect((await read({})).content).toContain('line 120');
  });

  it('sends the rest when the model asks past what it was shown', async () => {
    await fs.writeFile(path.join(dir, 'app.ts'), numbered(900), 'utf-8');
    const first = await read({});
    // The budget cut it at 500; 501-900 is content the model has never seen.
    expect(first.content).toContain('line 500');
    const more = await read({ start_line: 501, end_line: 900 });
    expect(more.content).toContain('line 900');
  });

  it('says nothing about an unchanged file it was never given', async () => {
    // No prior read at all — the ordinary first call must not be swallowed.
    expect((await read({})).content).toContain('line 1');
  });
});
