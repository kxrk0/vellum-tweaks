import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import { ComposerStatusLine } from './ComposerStatusLine';
import { useChat } from '@/stores/chat';

/**
 * A provider with no key is told BEFORE the message is typed.
 *
 * The only guard for this ran at send time (ChatInput's API-key guard): a new
 * user reached the composer, typed a whole question, pressed send, and only
 * then learned the app could not answer it. Provider setup lives in Settings
 * by deliberate choice — onboarding lets people into the app first — but
 * "later" was being enforced as "after you have already typed".
 */

function setState(over: Partial<ReturnType<typeof useChat.getState>>): void {
  act(() => {
    useChat.setState({
      // A non-empty version is the signal that bootstrap has answered. Before
      // it does, configuredProviders is empty because it is UNKNOWN, not
      // because nothing is configured.
      version: '9.9.9',
      provider: 'anthropic',
      configuredProviders: [],
      ...over,
    } as Partial<ReturnType<typeof useChat.getState>>);
  });
}

beforeEach(() => {
  cleanup();
  // Siblings in this row subscribe on mount; give them no-op channels so the
  // test is about the chip and not about the row's other members.
  (window as unknown as { api: unknown }).api = {
    diff: { onRequest: () => () => {}, onResolved: () => () => {} },
    memory: { onSuggestion: () => () => {} },
    lsp: { onDiagnostics: () => () => {} },
  };
});

describe('NoKeyChip', () => {
  it('warns when the selected provider has no key', () => {
    setState({ provider: 'anthropic', configuredProviders: [] });
    render(<ComposerStatusLine />);
    expect(screen.getByText(/no anthropic key/i)).toBeTruthy();
  });

  it('names the provider the composer will actually send to', () => {
    setState({ provider: 'ollama', configuredProviders: ['anthropic'] });
    render(<ComposerStatusLine />);
    // Having SOME key is not having THIS one — the old send-time guard got
    // this right and nothing on screen did.
    expect(screen.getByText(/no ollama key/i)).toBeTruthy();
  });

  it('says nothing once the key is there', () => {
    setState({ provider: 'anthropic', configuredProviders: ['anthropic'] });
    render(<ComposerStatusLine />);
    expect(screen.queryByText(/key/i)).toBeNull();
  });

  it('stays quiet until bootstrap has answered', () => {
    // An empty list before init means "not known yet". Warning then would
    // flash on every launch, which teaches people to ignore the warning.
    setState({ version: '', provider: 'anthropic', configuredProviders: [] });
    render(<ComposerStatusLine />);
    expect(screen.queryByText(/key/i)).toBeNull();
  });

  it('opens Settings on the providers tab', () => {
    setState({ provider: 'anthropic', configuredProviders: [] });
    render(<ComposerStatusLine />);
    let detail: unknown = null;
    window.addEventListener('vlm:open-settings', (e) => {
      detail = (e as CustomEvent).detail;
    });
    act(() => {
      screen.getByText(/no anthropic key/i).click();
    });
    expect(detail).toEqual({ tab: 'providers' });
  });
});
