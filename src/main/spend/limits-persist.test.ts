import { describe, it, expect, vi, afterAll } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * A limit that did not reach disk is not a limit.
 *
 * `setLimits` moved the in-memory budget first and wrote afterwards, so a
 * failed write left the engine enforcing a ceiling the file had never heard
 * of — and, because `notify()` sat after the throw, the UI kept showing the
 * old numbers while the new ones decided whether a turn was allowed to run.
 * The next boot reads the file and silently reverts, which is the worst shape
 * this can take: the limit works until it doesn't and nothing says when.
 */

// A FILE where a directory is wanted, so the write fails the way a full or
// read-only disk does, without mocking the filesystem.
const notADir = path.join(os.tmpdir(), `vellum-spend-notadir-${process.pid}`);
fs.writeFileSync(notADir, 'not a directory');
afterAll(() => {
  try {
    fs.unlinkSync(notADir);
  } catch {
    /* already gone */
  }
});

vi.mock('electron', () => ({ app: { getPath: () => notADir } }));

const { SpendManager } = await import('./spend-manager');
type LLMAuditLog = import('../privacy/llm-audit-log').LLMAuditLog;

const emptyLog = { list: async () => [] } as unknown as LLMAuditLog;

describe('persisting spend limits', () => {
  it('keeps the old limits when the write fails', async () => {
    const m = new SpendManager(emptyLog);
    const before = m.getLimits();

    await expect(m.setLimits({ dailyTokens: 12_345 })).rejects.toThrow();

    // The engine must not be enforcing a number the file never received.
    expect(m.getLimits().dailyTokens).toBe(before.dailyTokens);
  });

  it('does not announce a change that did not happen', async () => {
    const m = new SpendManager(emptyLog);
    const seen: number[] = [];
    m.onChange(() => seen.push(m.getLimits().dailyTokens ?? -1));

    await expect(m.setLimits({ dailyTokens: 999 })).rejects.toThrow();
    expect(seen).toEqual([]);
  });
});
