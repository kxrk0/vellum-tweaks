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
const getSettings = vi.fn();
const setSettings = vi.fn();
let emitProgress: (p: IndexStatus['progress']) => void = () => {};
let emitError: (m: string) => void = () => {};

beforeEach(() => {
  cleanup();
  // jsdom has no layout, so it ships no scrollIntoView — Select keeps the
  // active row in view with it.
  Element.prototype.scrollIntoView = function scrollIntoView(): void {};
  getStatus.mockReset();
  reindex.mockReset().mockResolvedValue(undefined);
  cancel.mockReset().mockResolvedValue(undefined);
  getSettings.mockReset().mockResolvedValue(null);
  setSettings.mockReset().mockResolvedValue(undefined);
  (window as unknown as { api: unknown }).api = {
    index: {
      getStatus,
      reindex,
      cancel,
      getSettings,
      setSettings,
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
      fireEvent.click(screen.getByRole('button', { name: /reindex/i }));
    });
    expect(reindex).toHaveBeenCalled();

    act(() => {
      emitProgress({ state: 'running', current: 40, total: 300 });
    });
    expect(screen.getByText(/indexing 40\/300/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /stop/i }));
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

/**
 * Choosing the embedder, and being able to stop choosing.
 *
 * Showing which one runs explains a failure; picking one is what fixes it.
 * `Index.SetSettings` was fully built and had no caller — and before a caller
 * could exist the credential had to stop being written to a plain-text file
 * (cde3702a), which is why only the provider travels here.
 */
describe('CodebaseIndexRow embedder picker', () => {
  const open = async (): Promise<void> => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /embedder/i }));
    });
  };

  it('starts on automatic when nothing has been chosen', async () => {
    getSettings.mockResolvedValue(null);
    await mount();
    expect(screen.getByRole('button', { name: /embedder/i }).textContent).toMatch(/automatic/i);
  });

  it('shows the saved choice rather than the running one', async () => {
    // Different facts: the row's status line says what is RUNNING, the picker
    // says what was CHOSEN, and with nothing chosen they can disagree.
    getSettings.mockResolvedValue({ provider: 'openrouter' });
    await mount();
    expect(screen.getByRole('button', { name: /embedder/i }).textContent).toMatch(/openrouter/);
  });

  it('sends only the provider, never a key', async () => {
    await mount();
    await open();
    await act(async () => {
      fireEvent.click(screen.getByText('openai'));
    });
    expect(setSettings).toHaveBeenCalledWith({ provider: 'openai' });
    expect(JSON.stringify(setSettings.mock.calls[0])).not.toMatch(/apiKey/);
  });

  it('hands the choice back with null, which is the way to automatic', async () => {
    // `loadSettings` answers null for "never chosen", so deleting the file is
    // the only route back — without it the first pick is a one-way door.
    getSettings.mockResolvedValue({ provider: 'openai' });
    await mount();
    await open();
    await act(async () => {
      fireEvent.click(screen.getByText(/automatic/i));
    });
    expect(setSettings).toHaveBeenCalledWith(null);
  });

  it('puts the picker back when the provider has no key', async () => {
    // createEmbedder throws by name. The index is still running on the old
    // embedder, so the control must not claim the new one.
    getSettings.mockResolvedValue(null);
    setSettings.mockRejectedValue(new Error('Cannot use the openai embedder: OpenAI embedder requires an apiKey'));
    await mount();
    await open();
    await act(async () => {
      fireEvent.click(screen.getByText('openai'));
    });
    expect(screen.getByRole('button', { name: /embedder/i }).textContent).toMatch(/automatic/i);
  });
});
