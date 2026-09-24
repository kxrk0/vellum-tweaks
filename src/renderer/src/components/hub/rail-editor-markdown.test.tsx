import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { useEditorTabs } from '@/stores/editor-tabs';

/**
 * A Markdown file opens as the document it is (user request 2026-09-24, with
 * a reference): rendered, with its frontmatter as a ledger and its links
 * resolved against its own folder — and the editor is not loaded until the
 * reader asks for Raw.
 */

const { create, peek } = vi.hoisted(() => ({
  create: vi.fn(() => ({
    onDidChangeModelContent: () => ({ dispose: () => {} }),
    setModel: () => {},
    focus: () => {},
    dispose: () => {},
    getValue: () => '',
    revealLineInCenter: () => {},
    setPosition: () => {},
  })),
  peek: vi.fn(),
}));

vi.mock('monaco-editor', () => ({
  editor: {
    defineTheme: () => {},
    create,
    getModel: () => null,
    createModel: () => ({ getValue: () => '', setValue: () => {} }),
  },
  Uri: { parse: (s: string) => s },
}));

vi.mock('@/lib/file-peek', () => ({ peekFile: peek }));

const DOC = [
  '---',
  'name: release-notes',
  'description: Write the notes for a release.',
  '---',
  '',
  '# Release notes',
  '',
  'See [the product note](00-product.md) first.',
].join('\n');

beforeEach(() => {
  cleanup();
  create.mockClear();
  peek.mockClear();
  // The preview's links reach main through `host`, which subscribes to the
  // agent stream when it is first imported.
  (window as unknown as { api: unknown }).api = { chat: { onAgentEvent: () => () => {} } };
  useEditorTabs.setState({
    tabs: [{ path: 'docs/SKILL.md', content: DOC, dirty: false }],
    activePath: 'docs/SKILL.md',
  });
});

describe('a Markdown tab in the rail editor', () => {
  it('opens as its document, frontmatter as fields, without loading the editor', async () => {
    const { RailEditorPane } = await import('./RailEditorPane');
    const { container } = render(<RailEditorPane />);

    expect(screen.getByRole('heading', { level: 1, name: 'Release notes' })).toBeTruthy();
    const terms = [...container.querySelectorAll('.vlm-doc-meta dt')].map((d) => d.textContent);
    expect(terms).toEqual(['name', 'description']);
    // The fence and the keys are not left in the text.
    expect(container.querySelector('.vlm-doc')?.textContent).not.toContain('---');
    expect(screen.getByRole('button', { name: 'Preview' }).getAttribute('aria-pressed')).toBe('true');
    // Monaco arrives by dynamic import: give a load that should not have
    // started the time it would take to finish.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(create).not.toHaveBeenCalled();
  });

  it('opens a relative link against the document’s own folder', async () => {
    const { RailEditorPane } = await import('./RailEditorPane');
    render(<RailEditorPane />);
    fireEvent.click(screen.getByRole('link', { name: 'the product note' }));
    expect(peek).toHaveBeenCalledWith('docs/00-product.md', undefined);
  });

  it('loads the editor when the reader switches to Raw', async () => {
    const { RailEditorPane } = await import('./RailEditorPane');
    const { container } = render(<RailEditorPane />);
    fireEvent.click(screen.getByRole('button', { name: 'Raw' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(container.querySelector('.vlm-doc')).toBeNull();
  });

  it('leaves any other file in the editor, with no switch', async () => {
    useEditorTabs.setState({
      tabs: [{ path: 'src/money.ts', content: 'export const cents = 100;', dirty: false }],
      activePath: 'src/money.ts',
    });
    const { RailEditorPane } = await import('./RailEditorPane');
    render(<RailEditorPane />);
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  });
});
