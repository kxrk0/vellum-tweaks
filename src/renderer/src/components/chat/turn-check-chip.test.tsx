import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { ComposerStatusLine } from './ComposerStatusLine';
import { useChat } from '@/stores/chat';

/**
 * The project's own verification, finally on screen.
 *
 * `runPostTurnCheck` has been running the configured auto-stages — typecheck by
 * default — after every file-writing turn, once the turn has fully settled. It
 * broadcasts ONLY on failure and only to the renderer: the model is
 * deliberately never told, because the three end-of-turn mechanisms removed in
 * 2026-08-17 each sent it back to work and bought a second summary. "The check
 * itself was never the problem; feeding the result back was."
 *
 * Nothing in the renderer had ever subscribed. The check ran, found the broken
 * build, and the result died at the last hop.
 */

let emit: (p: { stage: string; errorCount: number | null; chatId: string | null }) => void = () => {};

beforeEach(() => {
  cleanup();
  (window as unknown as { api: unknown }).api = {
    verify: {
      onTurnCheck: (cb: typeof emit) => {
        emit = cb;
        return () => undefined;
      },
    },
    diff: { onRequest: () => () => {}, onResolved: () => () => {} },
    memory: { onSuggestion: () => () => {} },
    lsp: { onDiagnostics: () => () => {} },
    diagnostics: { onPreflight: () => () => {} },
  };
  act(() => {
    useChat.setState({
      version: '9.9.9',
      provider: 'anthropic',
      configuredProviders: ['anthropic'],
      busy: false,
    } as Partial<ReturnType<typeof useChat.getState>>);
  });
});

const fail = (p: { stage: string; errorCount: number | null }): void => {
  act(() => {
    emit({ ...p, chatId: 'c1' });
  });
};

describe('TurnCheckChip', () => {
  it('says nothing while the build is fine', () => {
    render(<ComposerStatusLine />);
    expect(screen.queryByText(/typecheck/i)).toBeNull();
  });

  it('names the stage and the error count when the check fails', () => {
    render(<ComposerStatusLine />);
    fail({ stage: 'typecheck', errorCount: 3 });
    expect(screen.getByText(/typecheck: 3 errors/i)).toBeTruthy();
  });

  it('names the stage alone when the runner could not count', () => {
    // errorCount is null when the stage's output has no parseable count —
    // "failed" is still the fact, and a made-up number would be worse.
    render(<ComposerStatusLine />);
    fail({ stage: 'tests', errorCount: null });
    expect(screen.getByText(/tests failed/i)).toBeTruthy();
  });

  it('clears when the next turn starts', () => {
    // The last turn's build is not this turn's news, and the check runs again
    // if this turn writes anything.
    render(<ComposerStatusLine />);
    fail({ stage: 'typecheck', errorCount: 1 });
    act(() => {
      useChat.setState({ busy: true });
    });
    expect(screen.queryByText(/typecheck/i)).toBeNull();
  });

  it('hands the fix to the composer rather than to the harness', () => {
    // Clicking is the USER deciding to feed the result back, which is a
    // different act from the harness steering the model after it finished.
    render(<ComposerStatusLine />);
    fail({ stage: 'typecheck', errorCount: 2 });
    let text: string | null = null;
    window.addEventListener('vlm:fill-chat-input', (e) => {
      text = (e as CustomEvent<{ text: string }>).detail.text;
    });
    act(() => {
      screen.getByText(/typecheck: 2 errors/i).click();
    });
    expect(text).toMatch(/typecheck/);
    expect(screen.queryByText(/typecheck: 2 errors/i)).toBeNull();
  });
});
