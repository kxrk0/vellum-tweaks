import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { useEditorTabs } from '@/stores/editor-tabs';

/**
 * One failed Monaco load used to be the answer for the whole session.
 *
 * The loader kept the first import's promise, rejected or not, and the error
 * panel replaced the element the editor mounts into — so after a single
 * "Failed to fetch dynamically imported module" every file opened showed the
 * same failure until the window was reloaded (user report 2026-09-24).
 */

const { create, loads } = vi.hoisted(() => {
  const create = vi.fn(() => ({
    onDidChangeModelContent: () => ({ dispose: () => {} }),
    setModel: () => {},
    focus: () => {},
    dispose: () => {},
    getValue: () => '',
  }));
  return { create, loads: { failNext: true } };
});

vi.mock('monaco-editor', () => {
  if (loads.failNext) {
    loads.failNext = false;
    throw new Error('Failed to fetch dynamically imported module: /deps/monaco-editor.js');
  }
  return {
    editor: {
      defineTheme: () => {},
      create,
      getModel: () => null,
      createModel: () => ({ getValue: () => '', setValue: () => {} }),
    },
    Uri: { parse: (s: string) => s },
  };
});

beforeEach(() => {
  cleanup();
  create.mockClear();
  // The preview's links reach main through `host`, which subscribes to the
  // agent stream when it is first imported.
  (window as unknown as { api: unknown }).api = { chat: { onAgentEvent: () => () => {} } };
  useEditorTabs.setState({
    // A code file: a Markdown one opens as its document and loads no editor.
    tabs: [{ path: 'src/money.ts', content: 'export const cents = 100;', dirty: false }],
    activePath: 'src/money.ts',
  });
});

describe('the rail editor', () => {
  it('loads Monaco again on Retry after a failed load', async () => {
    const { RailEditorPane } = await import('./RailEditorPane');
    render(<RailEditorPane />);

    await screen.findByRole('alert');
    expect(create).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
