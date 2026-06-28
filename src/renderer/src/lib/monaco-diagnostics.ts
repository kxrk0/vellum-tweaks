import type * as Monaco from 'monaco-editor';
import type { VlmFillChatInputDetail } from './monaco-vellum-actions';

// Languages that have marker / diagnostic support wired through the LSP host.
const DIAGNOSTIC_LANGUAGES = new Set([
  'typescript',
  'javascript',
  'typescriptreact',
  'javascriptreact',
]);

// ── Prompt builder ─────────────────────────────────────────────────────────

function buildDiagnosticPrompt(
  severity: string,
  path: string,
  lineNo: number,
  message: string,
  code: string | number | undefined,
  selectionText: string
): string {
  const fence = '```';
  const codeLabel = code !== undefined ? ` (${code})` : '';
  const location = `@${path} at line ${lineNo}`;

  return (
    `Fix this ${severity}${codeLabel} in ${location}:\n\n` +
    `  ${message}\n\n` +
    `The offending code is:\n${fence}\n${selectionText}\n${fence}`
  );
}

// ── Marker subscription ────────────────────────────────────────────────────

/**
 * Subscribes to Monaco marker changes for the given editor's model URI.
 * `onChange` fires immediately with current markers and again on every update.
 * Returns a cleanup disposable.
 */
export function subscribeDiagnostics(
  editor: Monaco.editor.IStandaloneCodeEditor,
  monacoNs: typeof Monaco,
  onChange: (markers: Monaco.editor.IMarker[]) => void
): Monaco.IDisposable {
  function getMarkers(): Monaco.editor.IMarker[] {
    const model = editor.getModel();
    if (!model) return [];
    return monacoNs.editor.getModelMarkers({ resource: model.uri });
  }

  // Fire with current state immediately so callers don't have to prime.
  onChange(getMarkers());

  return monacoNs.editor.onDidChangeMarkers((uris) => {
    const model = editor.getModel();
    if (!model) return;
    const affected = uris.some((u) => u.toString() === model.uri.toString());
    if (affected) onChange(getMarkers());
  });
}

// ── Code-action provider ───────────────────────────────────────────────────

/**
 * Registers a Monaco code-action provider that surfaces "Ask Vellum to fix
 * this diagnostic" quick-fixes for every error/warning marker on the cursor's
 * line. Uses `provideCodeActions` (the standard interface) so Monaco renders
 * the familiar lightbulb / Cmd+. menu.
 *
 * Returns the disposable so the caller can tear down on unmount.
 */
export function attachDiagnosticsActions(
  _editor: Monaco.editor.IStandaloneCodeEditor,
  monacoNs: typeof Monaco
): Monaco.IDisposable {
  // Register once for each supported language; Monaco deduplicates by
  // language selector identity — registering for the same language again
  // from a different pane is harmless (Monaco merges providers).
  const disposables: Monaco.IDisposable[] = [];

  for (const lang of DIAGNOSTIC_LANGUAGES) {
    const disposable = monacoNs.languages.registerCodeActionProvider(lang, {
      provideCodeActions(
        model: Monaco.editor.ITextModel,
        range: Monaco.Range,
        _context: Monaco.languages.CodeActionContext,
        _token: Monaco.CancellationToken
      ): Monaco.languages.CodeActionList {
        // Only surface actions for supported languages (safety net for '*' edge).
        if (!DIAGNOSTIC_LANGUAGES.has(model.getLanguageId())) {
          return { actions: [], dispose() {} };
        }

        const markers = monacoNs.editor.getModelMarkers({ resource: model.uri });

        // Keep markers that overlap the current selection / cursor line.
        const cursorLine = range.startLineNumber;
        const relevant = markers.filter(
          (m) =>
            (m.severity === monacoNs.MarkerSeverity.Error ||
              m.severity === monacoNs.MarkerSeverity.Warning) &&
            m.startLineNumber <= cursorLine &&
            m.endLineNumber >= cursorLine
        );

        if (relevant.length === 0) return { actions: [], dispose() {} };

        const rawPath = model.uri.fsPath;
        const path = rawPath.replace(/\\/g, '/');

        const actions: Monaco.languages.CodeAction[] = relevant.map((m) => {
          const severity =
            m.severity === monacoNs.MarkerSeverity.Error ? 'error' : 'warning';
          const codeValue =
            m.code === undefined
              ? undefined
              : typeof m.code === 'object'
                ? m.code.value
                : m.code;

          // Pull the offending line text as context.
          const lineText = model.getLineContent(m.startLineNumber);

          const promptText = buildDiagnosticPrompt(
            severity,
            path,
            m.startLineNumber,
            m.message,
            codeValue,
            lineText
          );

          const detail: VlmFillChatInputDetail = {
            text: promptText,
            sourcePath: path,
          };

          return {
            title: `Ask Vellum to fix: ${m.message.slice(0, 60)}${m.message.length > 60 ? '…' : ''}`,
            kind: 'quickfix',
            isPreferred: m.severity === monacoNs.MarkerSeverity.Error && relevant.length === 1,
            command: {
              id: 'vellum.diagnostics.fillChat',
              title: 'Fill Vellum chat input',
              arguments: [detail],
            },
            // No edit — this action's effect is dispatching the custom event.
            diagnostics: [
              {
                startLineNumber: m.startLineNumber,
                startColumn: m.startColumn,
                endLineNumber: m.endLineNumber,
                endColumn: m.endColumn,
                message: m.message,
                severity: m.severity,
              },
            ],
          };
        });

        return { actions, dispose() {} };
      },
    });
    disposables.push(disposable);
  }

  // Register the command that performs the actual dispatch (once per session).
  // Monaco tolerates re-registration — later calls are no-ops.
  const cmdDisposable = monacoNs.editor.registerCommand(
    'vellum.diagnostics.fillChat',
    (_accessor, detail: VlmFillChatInputDetail) => {
      window.dispatchEvent(
        new CustomEvent<VlmFillChatInputDetail>('vlm:fill-chat-input', { detail })
      );
    }
  );
  disposables.push(cmdDisposable);

  return {
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
