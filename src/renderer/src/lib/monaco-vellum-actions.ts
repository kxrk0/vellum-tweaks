import type * as Monaco from 'monaco-editor';

// ── Custom event type ──────────────────────────────────────────────────────

export interface VlmFillChatInputDetail {
  text: string;
  sourcePath: string;
}

declare global {
  interface WindowEventMap {
    'vlm:fill-chat-input': CustomEvent<VlmFillChatInputDetail>;
  }
}

// ── Prompt templates ───────────────────────────────────────────────────────

function buildPrompt(
  action: 'fix' | 'refactor' | 'explain' | 'addTests',
  path: string,
  selection: string,
  startLine: number,
  endLine: number
): string {
  const location =
    startLine === endLine
      ? `@${path} (line ${startLine})`
      : `@${path} (lines ${startLine}–${endLine})`;

  const fence = '```';

  switch (action) {
    case 'fix':
      return `Fix this code in ${location}:\n\n${fence}\n${selection}\n${fence}`;
    case 'refactor':
      return `Refactor this code in ${location} for clarity / DRY (preserve behavior):\n\n${fence}\n${selection}\n${fence}`;
    case 'explain':
      return `Explain what this code does in ${location}:\n\n${fence}\n${selection}\n${fence}`;
    case 'addTests':
      return `Add tests for this code in ${location}:\n\n${fence}\n${selection}\n${fence}`;
  }
}

// ── Action registration ────────────────────────────────────────────────────

/**
 * Registers the four "Ask Vellum" context-menu actions on a Monaco editor
 * instance. Path is resolved at run-time from the model's URI so the same
 * registration works across tab switches.
 */
export function registerVellumActions(
  editor: Monaco.editor.IStandaloneCodeEditor
): void {
  const actions: {
    id: string;
    label: string;
    order: number;
    kind: 'fix' | 'refactor' | 'explain' | 'addTests';
  }[] = [
    { id: 'vellum.askFix',      label: 'Ask Vellum to fix this',           order: 1, kind: 'fix' },
    { id: 'vellum.askRefactor', label: 'Ask Vellum to refactor this',       order: 2, kind: 'refactor' },
    { id: 'vellum.askExplain',  label: 'Ask Vellum to explain this',        order: 3, kind: 'explain' },
    { id: 'vellum.askAddTests', label: 'Ask Vellum to add tests for this',  order: 4, kind: 'addTests' },
  ];

  for (const { id, label, order, kind } of actions) {
    editor.addAction({
      id,
      label,
      contextMenuGroupId: 'vellum',
      contextMenuOrder: order,
      precondition: 'editorHasSelection && !editorReadonly',
      run(ed) {
        const sel = ed.getSelection();
        if (!sel || sel.isEmpty()) return;

        const model = ed.getModel();
        if (!model) return;

        const selection = model.getValueInRange(sel);
        if (!selection.trim()) return;

        // Resolve path at invocation time — matches tab currently open.
        const rawPath = model.uri.fsPath;
        // Normalise Windows back-slashes to forward-slashes for display.
        const path = rawPath.replace(/\\/g, '/');

        const text = buildPrompt(
          kind,
          path,
          selection,
          sel.startLineNumber,
          sel.endLineNumber
        );

        window.dispatchEvent(
          new CustomEvent('vlm:fill-chat-input', {
            detail: { text, sourcePath: path }
          })
        );
      }
    });
  }
}
