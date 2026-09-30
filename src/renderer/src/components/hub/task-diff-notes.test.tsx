import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import { TaskDiffOverlay } from './TaskDiffOverlay';
import { TASK_DIFF_TRUNCATED_NOTE, TASK_DIFF_UNCOMMITTED_MARKER } from '@shared/hunk-split';
import { useReviewNotes } from '@/stores/review-notes';

/**
 * A fleet task's diff takes notes, and "Request changes" sends them back to
 * the task that wrote the code: a follow-up in the same worktree, so the fix
 * lands where the change is. Notes on the Changes panel are a different diff
 * and never ride along.
 */

const committed = [
  'diff --git a/src/export.ts b/src/export.ts',
  'index 1111111..2222222 100644',
  '--- a/src/export.ts',
  '+++ b/src/export.ts',
  '@@ -1,2 +1,3 @@',
  ' export function run() {',
  '+  writeCsv(rows);',
  ' }',
].join('\n');
const uncommitted = [
  'diff --git a/src/rows.ts b/src/rows.ts',
  '--- a/src/rows.ts',
  '+++ b/src/rows.ts',
  '@@ -4 +4 @@',
  '-const cap = 10;',
  '+const cap = 1000;',
].join('\n');

const dispatch = vi.fn();

beforeEach(() => {
  cleanup();
  act(() => useReviewNotes.getState().clearForWorkspaceChange());
  dispatch.mockReset().mockResolvedValue({ id: 't2' });
  (window as unknown as { api: unknown }).api = { background: { dispatch, merge: vi.fn(), openPR: vi.fn() } };
});

/** The note editor a diff line opens — not the question box under the diff. */
const noteBox = (): HTMLElement => screen.getAllByRole('textbox').find((b) => b.getAttribute('aria-label') !== 'Ask about this change…')!;

function open(diff: string) {
  return render(
    <TaskDiffOverlay
      data={{ taskId: 'task-1', prompt: 'Add a CSV export', branch: 'vellum/csv-export', shortstat: '2 files changed', diff, mergeable: true }}
      onClose={() => {}}
      onMerged={() => {}}
    />
  );
}

describe('a task diff', () => {
  it('shows committed and uncommitted work apart, and says when it was cut', () => {
    open(`${committed}${TASK_DIFF_UNCOMMITTED_MARKER}${uncommitted}${TASK_DIFF_TRUNCATED_NOTE}`);
    expect(screen.getByText('Saved on the task’s branch')).toBeTruthy();
    expect(screen.getByText('In the task’s copy, not saved yet')).toBeTruthy();
    expect(screen.getByText(/cut at 200 KB/)).toBeTruthy();
    // The markers are not code: no line of the diff carries them.
    const rows = [...document.querySelectorAll('.vlm-changes-row')].map((r) => r.textContent);
    expect(rows.some((r) => r?.includes('uncommitted changes in the worktree'))).toBe(false);
    expect(rows.some((r) => r?.includes('truncated'))).toBe(false);
  });

  it('sends its notes back to the task as a follow-up in the same worktree', async () => {
    // A note on the Changes panel's diff is somebody else's review.
    act(() =>
      useReviewNotes.getState().setNote({ scope: 'changes', path: 'README.md', line: 1, removed: false, code: '+x', text: 'not for the task' })
    );
    open(committed);
    fireEvent.click(screen.getAllByRole('option').find((o) => o.textContent?.includes('writeCsv'))!);
    const box = noteBox();
    fireEvent.change(box, { target: { value: 'Escape commas inside a field.' } });
    fireEvent.keyDown(box, { key: 'Enter' });

    fireEvent.click(screen.getByText('Request changes'));
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    const req = dispatch.mock.calls[0]![0];
    expect(req.resumeTaskId).toBe('task-1');
    expect(req.prompt).toContain('vellum/csv-export');
    expect(req.prompt).toContain('src/export.ts:2');
    expect(req.prompt).toContain('Escape commas inside a field.');
    expect(req.prompt).not.toContain('not for the task');

    // Sent, so they are the task's now; the panel's note is untouched.
    const left = Object.values(useReviewNotes.getState().notes);
    expect(left.map((n) => n.scope)).toEqual(['changes']);
  });

  it('keeps the notes when the dispatch is refused', async () => {
    dispatch.mockRejectedValueOnce(new Error('Task task-1 is still running.'));
    open(committed);
    fireEvent.click(screen.getAllByRole('option').find((o) => o.textContent?.includes('writeCsv'))!);
    fireEvent.change(noteBox(), { target: { value: 'keep me' } });
    fireEvent.keyDown(noteBox(), { key: 'Enter' });
    fireEvent.click(screen.getByText('Request changes'));
    await waitFor(() => expect(dispatch).toHaveBeenCalled());
    expect(Object.values(useReviewNotes.getState().notes).map((n) => n.text)).toEqual(['keep me']);
  });
});

describe('applying a task to your tree', () => {
  it('writes it through this machine for a local task and through the runner for a remote one', async () => {
    const apply = vi.fn().mockResolvedValue({ files: 2 });
    const taskApply = vi.fn().mockResolvedValue({ files: 1 });
    (window as unknown as { api: unknown }).api = { background: { dispatch, apply, merge: vi.fn(), openPR: vi.fn() }, remote: { taskApply } };
    const base = { taskId: 'task-1', prompt: 'Add a CSV export', branch: 'vellum/csv-export', shortstat: '', diff: committed, mergeable: true };
    const { unmount } = render(<TaskDiffOverlay data={base} onClose={() => {}} onMerged={() => {}} />);
    fireEvent.click(screen.getByText('Copy into my files'));
    // The whole change names no files.
    await waitFor(() => expect(apply).toHaveBeenCalledWith('task-1', undefined));
    unmount();

    render(<TaskDiffOverlay data={{ ...base, runner: 'box' }} onClose={() => {}} onMerged={() => {}} />);
    fireEvent.click(screen.getByText('Copy into my files'));
    await waitFor(() => expect(taskApply).toHaveBeenCalledWith('box', 'task-1', undefined));
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('applies only the files left checked', async () => {
    const apply = vi.fn().mockResolvedValue({ files: 1 });
    (window as unknown as { api: unknown }).api = { background: { dispatch, apply, merge: vi.fn(), openPR: vi.fn() } };
    render(
      <TaskDiffOverlay
        data={{ taskId: 'task-1', prompt: 'p', branch: 'b', shortstat: '', diff: `${committed}\n${uncommitted}`, mergeable: true }}
        onClose={() => {}}
        onMerged={() => {}}
      />
    );
    fireEvent.click(screen.getByLabelText('Copy src/rows.ts into your files'));
    fireEvent.click(screen.getByText('Copy 1 of 2 files'));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('task-1', ['src/export.ts']));
  });

  it('is not offered while merging would conflict', () => {
    render(
      <TaskDiffOverlay
        data={{ taskId: 't', prompt: 'p', branch: 'b', shortstat: '', diff: committed, mergeable: true, conflicts: { base: 'main', files: ['a'] } }}
        onClose={() => {}}
        onMerged={() => {}}
      />
    );
    expect(screen.queryByText('Copy into my files')).toBeNull();
  });
});

describe('a terminal in the task’s worktree', () => {
  it('opens a shell there and hands it to the terminal dock', async () => {
    const openTerminal = vi.fn().mockResolvedValue({ sessionId: 's9' });
    (window as unknown as { api: unknown }).api = { background: { dispatch, openTerminal, merge: vi.fn(), openPR: vi.fn() } };
    const adopted: unknown[] = [];
    const onAdopt = (e: Event): void => void adopted.push((e as CustomEvent).detail);
    window.addEventListener('vlm:terminal-adopt', onAdopt);
    try {
      render(<TaskDiffOverlay data={{ taskId: 'task-1', prompt: 'p', branch: 'b', shortstat: '', diff: committed, mergeable: true }} onClose={() => {}} onMerged={() => {}} />);
      fireEvent.click(screen.getByLabelText('Open a terminal in the task’s copy of the project'));
      await waitFor(() => expect(adopted).toEqual([{ sessionId: 's9' }]));
      expect(openTerminal).toHaveBeenCalledWith('task-1');
    } finally {
      window.removeEventListener('vlm:terminal-adopt', onAdopt);
    }
  });
});

describe('asking about a task’s change', () => {
  it('shows the answer above the diff, and offers no question for a runner’s task', async () => {
    const askAboutTask = vi.fn().mockResolvedValue('It writes the header row once.');
    (window as unknown as { api: unknown }).api = { background: { dispatch, askAboutTask, merge: vi.fn(), openPR: vi.fn() } };
    const base = { taskId: 'task-1', prompt: 'p', branch: 'b', shortstat: '', diff: committed, mergeable: true };
    const { unmount } = render(<TaskDiffOverlay data={base} onClose={() => {}} onMerged={() => {}} />);
    fireEvent.change(screen.getByLabelText('Ask about this change…'), { target: { value: 'Is the header written twice?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await waitFor(() => expect(screen.getByText('It writes the header row once.')).toBeTruthy());
    expect(askAboutTask).toHaveBeenCalledWith('task-1', 'Is the header written twice?');
    expect(screen.getByText('Is the header written twice?')).toBeTruthy();
    unmount();

    render(<TaskDiffOverlay data={{ ...base, runner: 'box' }} onClose={() => {}} onMerged={() => {}} />);
    expect(screen.queryByLabelText('Ask about this change…')).toBeNull();
  });
});

describe('explaining a task plainly', () => {
  it('asks the model for three plain sentences and shows them under the button’s own name', async () => {
    const askAboutTask = vi.fn().mockResolvedValue('It adds a CSV download. You get a new button. Nothing risky.');
    (window as unknown as { api: unknown }).api = { background: { dispatch, askAboutTask, merge: vi.fn(), openPR: vi.fn() } };
    render(<TaskDiffOverlay data={{ taskId: 'task-1', prompt: 'p', branch: 'b', shortstat: '', diff: committed, mergeable: true }} onClose={() => {}} onMerged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Explain it plainly' }));
    await waitFor(() => expect(screen.getByText('It adds a CSV download. You get a new button. Nothing risky.')).toBeTruthy());
    expect(askAboutTask.mock.calls[0]![1]).toMatch(/does not know git or programming/);
  });
});

describe('a task whose work is red', () => {
  it('sends what failed back to it, carrying its done-when lines to be run again', async () => {
    (window as unknown as { api: unknown }).api = { background: { dispatch, merge: vi.fn(), openPR: vi.fn() } };
    render(
      <TaskDiffOverlay
        data={{
          taskId: 'task-1',
          prompt: 'Add a CSV export',
          branch: 'b',
          shortstat: '',
          diff: committed,
          mergeable: true,
          acceptance: [{ command: 'npm test', status: 'fail', exitCode: 1, tail: 'FAIL header row' }],
        }}
        onClose={() => {}}
        onMerged={() => {}}
      />
    );
    fireEvent.click(screen.getByText('Let it fix'));
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    const req = dispatch.mock.calls[0]![0];
    expect(req).toMatchObject({ resumeTaskId: 'task-1', acceptance: ['npm test'] });
    expect(req.prompt).toContain('FAIL header row');
  });

  it('offers nothing to fix when it all passed', () => {
    render(
      <TaskDiffOverlay
        data={{ taskId: 't', prompt: 'p', branch: 'b', shortstat: '', diff: committed, mergeable: true, check: { status: 'pass', stages: ['typecheck'] } }}
        onClose={() => {}}
        onMerged={() => {}}
      />
    );
    expect(screen.queryByText('Let it fix')).toBeNull();
  });
});

describe('previewing a task', () => {
  it('opens the task’s own dev server in the Browser tab, and not for a runner’s task', async () => {
    const { usePreview } = await import('@/stores/preview');
    const { useLayout } = await import('@/stores/layout');
    const preview = vi.fn().mockResolvedValue({ ok: true, url: 'http://localhost:5174/' });
    (window as unknown as { api: unknown }).api = { background: { dispatch, preview, stopPreview: vi.fn(), merge: vi.fn(), openPR: vi.fn() } };
    const base = { taskId: 'task-1', prompt: 'p', branch: 'b', shortstat: '', diff: committed, mergeable: true };
    const { unmount } = render(<TaskDiffOverlay data={base} onClose={() => {}} onMerged={() => {}} />);
    fireEvent.click(screen.getByText('Preview'));
    await waitFor(() => expect(usePreview.getState().activeId).toBe('http://localhost:5174/'));
    expect(preview).toHaveBeenCalledWith('task-1');
    expect(useLayout.getState().railTab).toBe('preview');
    unmount();

    render(<TaskDiffOverlay data={{ ...base, runner: 'box' }} onClose={() => {}} onMerged={() => {}} />);
    expect(screen.queryByText('Preview')).toBeNull();
  });

  // A refusal used to be a thrown error whose English was all that crossed IPC.
  it('says why it could not start, in the reader’s words, and leaves the rail where it was', async () => {
    const { useLayout } = await import('@/stores/layout');
    useLayout.getState().setRailTab('git');
    const toasts: Array<{ tone: string; message: string }> = [];
    const onToast = (e: Event): void => toasts.push((e as CustomEvent).detail);
    window.addEventListener('vlm:toast', onToast);
    try {
      const preview = vi.fn().mockResolvedValue({ ok: false, code: 'exited', reason: 'npm run dev exited.', command: 'npm run dev', detail: 'Error: port 5174 in use' });
      (window as unknown as { api: unknown }).api = { background: { dispatch, preview, stopPreview: vi.fn(), merge: vi.fn(), openPR: vi.fn() } };
      render(<TaskDiffOverlay data={{ taskId: 'task-1', prompt: 'p', branch: 'b', shortstat: '', diff: committed, mergeable: true }} onClose={() => {}} onMerged={() => {}} />);
      fireEvent.click(screen.getByText('Preview'));
      await waitFor(() => expect(toasts.map((t) => t.message)).toContain('npm run dev exited before it printed an address. It said: Error: port 5174 in use'));
      expect(useLayout.getState().railTab).toBe('git');
    } finally {
      window.removeEventListener('vlm:toast', onToast);
    }
  });
});

describe('a task that would conflict', () => {
  it('offers to hand the conflict back instead of Merge, as a follow-up in its worktree', async () => {
    const merge = vi.fn();
    (window as unknown as { api: unknown }).api = { background: { dispatch, merge, openPR: vi.fn() } };
    render(
      <TaskDiffOverlay
        data={{
          taskId: 'task-1',
          prompt: 'Add a CSV export',
          branch: 'vellum/csv-export',
          shortstat: '',
          diff: committed,
          mergeable: true,
          conflicts: { base: 'main', files: ['src/export.ts'] },
        }}
        onClose={() => {}}
        onMerged={() => {}}
      />
    );
    expect(screen.getByText(/would conflict in src\/export\.ts/)).toBeTruthy();
    expect(screen.queryByText('Add to my project (merge)')).toBeNull();
    fireEvent.click(screen.getByText('Let it resolve'));
    await waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1));
    const req = dispatch.mock.calls[0]![0];
    expect(req.resumeTaskId).toBe('task-1');
    expect(req.prompt).toMatch(/^Merge `main` into this branch/);
    expect(req.prompt).toContain('- src/export.ts');
    expect(merge).not.toHaveBeenCalled();
  });
});

describe("a runner task's diff", () => {
  it('brings its branch here instead of offering a merge, and leaves the checkout to the user', async () => {
    const taskBring = vi.fn().mockResolvedValue({ branch: 'runner/box/csv-export', commits: 2 });
    const checkout = vi.fn().mockResolvedValue(undefined);
    (window as unknown as { api: unknown }).api = { remote: { taskBring }, git: { checkout } };
    const toasts: Array<{ tone: string; message: string }> = [];
    const onToast = (e: Event): void => toasts.push((e as CustomEvent).detail);
    window.addEventListener('vlm:toast', onToast);
    try {
      render(
        <TaskDiffOverlay
          data={{ taskId: 'task-1', prompt: 'Add a CSV export', branch: 'vellum/csv-export', shortstat: '', diff: committed, mergeable: true, runner: 'box' }}
          onClose={() => {}}
          onMerged={() => {}}
        />
      );
      expect(screen.queryByText('Add to my project (merge)')).toBeNull();
      fireEvent.click(screen.getByText('Bring here'));
      await waitFor(() => expect(taskBring).toHaveBeenCalledWith('box', 'task-1'));
      await waitFor(() => expect(toasts.some((t) => t.message.includes('runner/box/csv-export'))).toBe(true));
      expect(checkout).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('vlm:toast', onToast);
    }
  });
});
