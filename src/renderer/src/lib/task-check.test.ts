// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { asked } = vi.hoisted(() => ({ asked: [] as Array<{ title: string; danger?: boolean }> }));
vi.mock('@/components/ConfirmDialog', () => ({
  confirm: async (o: { title: string; danger?: boolean }) => {
    asked.push(o);
    return false;
  },
}));

const { confirmMergeAgainstCheck, taskCheckSentence } = await import('./task-check');
const { useLocaleStore } = await import('@/i18n');

beforeEach(() => {
  asked.length = 0;
});

describe('merging against a task check', () => {
  it('asks, as a danger, before merging a task whose checks fail — and a no stops it', async () => {
    expect(await confirmMergeAgainstCheck({ status: 'fail', stage: 'typecheck', errorCount: 3 })).toBe(false);
    expect(asked).toEqual([expect.objectContaining({ title: 'Merge a task whose typecheck fails?', danger: true })]);
  });

  it('asks before merging while the checks are still running', async () => {
    expect(await confirmMergeAgainstCheck({ status: 'running' })).toBe(false);
    expect(asked).toHaveLength(1);
  });

  it('merges without asking on a pass, a skip, or no check', async () => {
    expect(await confirmMergeAgainstCheck({ status: 'pass', stages: ['typecheck'] })).toBe(true);
    expect(await confirmMergeAgainstCheck({ status: 'skipped', reason: 'x' })).toBe(true);
    expect(await confirmMergeAgainstCheck(undefined)).toBe(true);
    expect(asked).toEqual([]);
  });
});

describe('taskCheckSentence', () => {
  it('says which stage failed and how badly, and why nothing was checked', () => {
    expect(taskCheckSentence({ status: 'fail', stage: 'typecheck', errorCount: 3 })).toBe('type check fails (3 errors)');
    expect(taskCheckSentence({ status: 'fail', stage: 'lint', errorCount: null })).toBe('lint fails');
    expect(taskCheckSentence({ status: 'skipped', reason: 'it changed nothing', code: 'no-changes' })).toBe('Not checked: it changed nothing');
    expect(taskCheckSentence({ status: 'pass', stages: ['typecheck', 'tests'] })).toBe('Checks pass: type check, tests');
  });

  // Main wrote the reason in English and the sentence around it was
  // translated: "Kontrol edilmedi: no check applies to what it changed".
  it('words a coded reason in the reader’s language, with the stage and the error it carries', async () => {
    useLocaleStore.getState().setLocale('tr');
    await vi.waitFor(() =>
      expect(taskCheckSentence({ status: 'skipped', reason: 'no check applies to what it changed', code: 'nothing-applies' })).toBe(
        'Kontrol edilmedi: değiştirdiği şeye uyan bir kontrol yok'
      )
    );
    expect(taskCheckSentence({ status: 'skipped', reason: 'tests could not run: spawn ENOENT', code: 'stage-error', stage: 'tests', detail: 'spawn ENOENT' })).toBe(
      'Kontrol edilmedi: testler çalışamadı: spawn ENOENT'
    );
    // A runner older than the codes sends only the English, and it is shown as it came.
    expect(taskCheckSentence({ status: 'skipped', reason: 'it changed nothing' })).toBe('Kontrol edilmedi: it changed nothing');
    useLocaleStore.getState().setLocale('en');
  });
});
