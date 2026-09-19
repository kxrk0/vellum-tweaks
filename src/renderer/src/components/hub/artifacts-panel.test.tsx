import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { ArtifactsPanel } from './ArtifactsPanel';
import { useChat, type ToolCallView } from '@/stores/chat';
import { useLayout } from '@/stores/layout';

/**
 * The panel that gives the agent's own documents somewhere to be.
 *
 * A written `.html` already reached the Preview tab and a plan already reached
 * the dock above the composer. A written `.md` — a spec, an implementation
 * plan, a report — reached nothing: it scrolled away in the transcript with
 * every other tool row, so the thing the turn was ABOUT was the one thing you
 * could not go back to.
 */

let n = 0;
const call = (over: Partial<ToolCallView>): ToolCallView =>
  ({ id: `t${n++}`, name: 'write_to_file', partialJson: '', status: 'success', ...over }) as ToolCallView;

function setCalls(...calls: ToolCallView[]): void {
  useChat.setState({
    toolCalls: Object.fromEntries(calls.map((c) => [c.id, c])),
    workspaceRoot: 'C:/repo',
  });
}

beforeEach(() => {
  cleanup();
  n = 0;
  useChat.setState({ toolCalls: {}, workspaceRoot: null });
  useLayout.setState({ railTab: 'artifacts' });
  (window as unknown as { api: unknown }).api = {
    editor: { openFile: vi.fn(async () => ({ content: '# Spec\n\nthe body', language: 'md', path: 'spec.md' })) },
  };
});

describe('the strip', () => {
  it('says nothing was produced rather than showing an empty frame', () => {
    render(<ArtifactsPanel />);
    expect(screen.getByText(/Nothing produced yet/)).toBeTruthy();
  });

  it('lists one tab per artifact, in first-appearance order', () => {
    setCalls(
      call({ finalInput: { path: 'index.html' } }),
      call({ finalInput: { path: 'docs/spec.md' } })
    );
    render(<ArtifactsPanel />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['index.html', 'spec.md']);
  });

  it('selects the first one without being asked', () => {
    setCalls(call({ finalInput: { path: 'a.html' } }));
    render(<ArtifactsPanel />);
    expect(screen.getByRole('tab').getAttribute('aria-selected')).toBe('true');
  });
});

describe('a document', () => {
  it('renders the file, through the same markdown pass as the reply', async () => {
    setCalls(call({ finalInput: { path: 'docs/spec.md' } }));
    render(<ArtifactsPanel />);
    await waitFor(() => expect(screen.getByText('Spec')).toBeTruthy());
    expect(screen.getByText('the body')).toBeTruthy();
  });

  it('says the file could not be read instead of rendering nothing', async () => {
    (window as unknown as { api: { editor: { openFile: unknown } } }).api.editor.openFile = vi.fn(
      async () => {
        throw new Error('ENOENT');
      }
    );
    setCalls(call({ finalInput: { path: 'gone.md' } }));
    render(<ArtifactsPanel />);
    await waitFor(() => expect(screen.getByText(/could not be read/)).toBeTruthy());
  });

  it('re-reads the file when the agent rewrites it', async () => {
    // The effect keyed on `path` alone, so an agent that rewrote the open
    // document left the panel showing the version it had when the tab was
    // opened — the transcript's own failure, one surface further on.
    const openFile = vi
      .fn()
      .mockResolvedValueOnce({ content: '# First', language: 'md', path: 'spec.md' })
      .mockResolvedValueOnce({ content: '# Second', language: 'md', path: 'spec.md' });
    (window as unknown as { api: { editor: { openFile: unknown } } }).api.editor.openFile =
      openFile;

    setCalls(call({ finalInput: { path: 'spec.md' } }));
    const { rerender } = render(<ArtifactsPanel />);
    await waitFor(() => expect(screen.getByText('First')).toBeTruthy());

    // A second successful write to the same path: the derivation's write count
    // moves, which is what the body is keyed on.
    setCalls(
      call({ id: 'w1', finalInput: { path: 'spec.md' } }),
      call({ id: 'w2', name: 'replace_in_file', finalInput: { path: 'spec.md' } })
    );
    rerender(<ArtifactsPanel />);
    await waitFor(() => expect(screen.getByText('Second')).toBeTruthy());
  });
});

describe('a page', () => {
  it('hands off to the Browser tab rather than opening a second webview', () => {
    setCalls(call({ finalInput: { path: 'index.html' } }));
    render(<ArtifactsPanel />);
    fireEvent.click(screen.getByText(/Open index\.html/));
    expect(useLayout.getState().railTab).toBe('preview');
  });
});

describe('keyboard', () => {
  it('moves between tabs with the arrows — the strip is a roving tabindex', () => {
    setCalls(
      call({ finalInput: { path: 'a.html' } }),
      call({ finalInput: { path: 'b.md' } })
    );
    render(<ArtifactsPanel />);
    const [first, second] = screen.getAllByRole('tab');
    expect(first!.getAttribute('tabindex')).toBe('0');
    expect(second!.getAttribute('tabindex')).toBe('-1');
    fireEvent.keyDown(first!, { key: 'ArrowRight' });
    expect(screen.getAllByRole('tab')[1]!.getAttribute('aria-selected')).toBe('true');
  });

  it('wraps at the end, so the strip has no dead edge', () => {
    setCalls(
      call({ finalInput: { path: 'a.html' } }),
      call({ finalInput: { path: 'b.md' } })
    );
    render(<ArtifactsPanel />);
    fireEvent.keyDown(screen.getAllByRole('tab')[0]!, { key: 'ArrowLeft' });
    expect(screen.getAllByRole('tab')[1]!.getAttribute('aria-selected')).toBe('true');
  });
});
