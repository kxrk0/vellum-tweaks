import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { ComposerStatusLine } from './ComposerStatusLine';
import { useChat } from '@/stores/chat';

/**
 * The languages the agent is editing blind.
 *
 * `previewDiagnostics` is the agent's edit-time feedback loop and it returns
 * `null` when there is no language server for the file's language: nobody
 * looked. `ServerRegistry` has always known — `onMissingServer` fires once per
 * language per workspace, carrying the exact install command — and the
 * broadcast reached nobody, so a Python or Go project got a harness that
 * checked nothing and never mentioned it.
 */

let emit: (h: { languageName: string; extension: string; installHint: string }) => void = () => {};

beforeEach(() => {
  cleanup();
  (window as unknown as { api: unknown }).api = {
    lsp: {
      onMissingServer: (cb: typeof emit) => {
        emit = cb;
        return () => undefined;
      },
      onDiagnostics: () => () => {},
    },
    verify: { onTurnCheck: () => () => {} },
    diff: { onRequest: () => () => {}, onResolved: () => () => {} },
    memory: { onSuggestion: () => () => {} },
    diagnostics: { onPreflight: () => () => {} },
  };
  act(() => {
    useChat.setState({
      version: '9.9.9',
      provider: 'anthropic',
      configuredProviders: ['anthropic'],
      busy: false,
      workspaceRoot: '/work/repo',
    } as Partial<ReturnType<typeof useChat.getState>>);
  });
});

const missing = (languageName: string, installHint: string): void => {
  act(() => {
    emit({ languageName, extension: '.x', installHint });
  });
};

describe('MissingServerChip', () => {
  it('says nothing when every language has a server', () => {
    render(<ComposerStatusLine />);
    expect(screen.queryByText(/server/i)).toBeNull();
  });

  it('names the language nobody is checking', () => {
    render(<ComposerStatusLine />);
    missing('Python', 'pip install pyright');
    expect(screen.getByText(/no Python server/i)).toBeTruthy();
  });

  it('collects several languages into one chip', () => {
    render(<ComposerStatusLine />);
    missing('Python', 'pip install pyright');
    missing('Go', 'go install golang.org/x/tools/gopls@latest');
    expect(screen.getByText(/no Python, Go server/i)).toBeTruthy();
  });

  it('types the install command onto the prompt line instead of running it', () => {
    render(<ComposerStatusLine />);
    missing('Python', 'pip install pyright');
    let typed: string | null = null;
    window.addEventListener('vlm-terminal-type', (e) => {
      typed = (e as CustomEvent<{ text: string }>).detail.text;
    });
    act(() => {
      screen.getByText(/no Python server/i).click();
    });
    expect(typed).toBe('pip install pyright');
    // No carriage return: the command lands where a typed one would and Enter
    // stays the user's. A chip that installs software by itself is not a chip.
    expect(typed).not.toMatch(/[\r\n]/);
  });

  it('keeps the languages it has not answered yet', () => {
    render(<ComposerStatusLine />);
    missing('Python', 'pip install pyright');
    missing('Go', 'go install gopls');
    act(() => {
      screen.getByText(/no Python, Go server/i).click();
    });
    expect(screen.getByText(/no Go server/i)).toBeTruthy();
  });

  it('forgets everything when the workspace changes', () => {
    // The registry's tombstone suppresses repeats within one folder; a
    // different folder is a different question and will re-emit its own.
    render(<ComposerStatusLine />);
    missing('Python', 'pip install pyright');
    act(() => {
      useChat.setState({ workspaceRoot: '/work/other' });
    });
    expect(screen.queryByText(/no Python server/i)).toBeNull();
  });
});
