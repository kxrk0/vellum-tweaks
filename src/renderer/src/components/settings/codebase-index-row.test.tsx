import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
import type { IndexStatus } from '@shared/types';
import { CodebaseIndexRow } from './CodebaseIndexRow';

/**
 * The index says whether it can work, not just how big it is.
 *
 * `search_code` once reported itself unavailable forever on a machine with no
 * usable embedder — it costs ~197 tokens of definition on every request and
 * every failure path names it as the way out — and the reason lived in
 * `logger.warn('[index] embedder unavailable')`. Finding that took a
 * measurement, because the app had no surface for any of it.
 *
 * The stored setting could not have told the truth either: with nothing saved
 * the embedder is derived from the keys that exist, and a stored config that
 * can no longer be built leaves none at all. So the row reads the LIVE one.
 */

const getStatus = vi.fn();
const reindex = vi.fn();
const cancel = vi.fn();
let emitProgress: (p: IndexStatus['progress']) => void = () => {};
let emitError: (m: string) => void = () => {};

beforeEach(() => {
  cleanup();
  getStatus.mockReset();
  reindex.mockReset().mockResolvedValue(undefined);
  cancel.mockReset().mockResolvedValue(undefined);
  (window as unknown as { api: unknown }).api = {
    index: {
      getStatus,
      reindex,
      cancel,
      onProgress: (cb: typeof emitProgress) => {
        emitProgress = cb;
        return () => undefined;
      },
      onError: (cb: typeof emitError) => {
        emitError = cb;
        return () => undefined;
      },
    },
  };
});

const status = (over: Partial<IndexStatus> = {}): IndexStatus => ({
  count: 1240,
  progress: { state: 'idle', current: 0, total: 0 },
  embedder: { name: 'OpenRouter', model: 'openai/text-embedding-3-small' },
  ...over,
});

async function mount(s: IndexStatus | null = status()): Promise<void> {
  getStatus.mockResolvedValue(s);
  await act(async () => {
    render(<CodebaseIndexRow />);
  });
}

describe('CodebaseIndexRow', () => {
  it('names the model that built the index, and how much of it there is', async () => {
    await mount();
    expect(screen.getByText(/1240 chunks/)).toBeTruthy();
    expect(screen.getByText(/text-embedding-3-small/)).toBeTruthy();
  });

  it('says search_code cannot work when there is no embedder', async () => {
    await mount(status({ embedder: null }));
    expect(screen.getByText(/search_code is unavailable/i)).toBeTruthy();
  });

  it('says nothing before the first read lands', () => {
    // Unknown is not absent — warning on an unresolved read is how a warning
    // teaches people to ignore it.
    getStatus.mockReturnValue(new Promise(() => {}));
    render(<CodebaseIndexRow />);
    expect(screen.queryByText(/unavailable/i)).toBeNull();
  });

  it('asks for a reindex and offers to stop a running one', async () => {
    await mount();
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    expect(reindex).toHaveBeenCalled();

    act(() => {
      emitProgress({ state: 'running', current: 40, total: 300 });
    });
    expect(screen.getByText(/indexing 40\/300/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    expect(cancel).toHaveBeenCalled();
  });

  it('re-reads the count when a run finishes, because progress does not carry it', async () => {
    await mount();
    getStatus.mockResolvedValue(status({ count: 9000 }));
    await act(async () => {
      emitProgress({ state: 'idle', current: 300, total: 300 });
    });
    expect(screen.getByText(/9000 chunks/)).toBeTruthy();
  });

  it('lets an error take the status line rather than hiding under the label', async () => {
    await mount();
    await act(async () => {
      emitError('embed request failed: 401');
    });
    expect(screen.getByText(/401/)).toBeTruthy();
  });
});
