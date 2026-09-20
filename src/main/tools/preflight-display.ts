import type { ToolDisplay } from '@shared/types';
import type { PreviewDiagnostic } from '../lsp/lsp-host';

/**
 * The LSP pre-flight's findings, as the tool card draws them.
 *
 * `ToolDisplay` has declared a `diagnostics` kind since the type was written,
 * `ToolCallCard` renders a full `DiagnosticsList` for it, and `agent.ts`
 * persists a ToolDisplay to `ui_meta` so it replays with the transcript —
 * while nothing in main ever built one. The pre-flight already computes these
 * findings on every write: it returns them as TEXT for the model and
 * broadcasts a count to the composer's status chip. This is the third
 * consumer, and the only one the transcript keeps.
 *
 * Lifted out of `lspPreflight` rather than written inline there for the reason
 * `run-fold.mjs` and `code-search.ts` were: inline it would have one caller
 * and no test.
 */

/** The card shows this many rows; the rest are counted, not drawn. */
const MAX_ROWS = 20;

type DiagnosticsDisplay = Extract<ToolDisplay, { kind: 'diagnostics' }>;

export function preflightDisplay(
  relPath: string,
  language: string,
  found: PreviewDiagnostic[] | null
): DiagnosticsDisplay | null {
  // `null` is "no server looked", `[]` is "looked, found none". Neither is a
  // finding, and the distinction is load-bearing elsewhere.
  if (!found || found.length === 0) return null;

  const shown = found.slice(0, MAX_ROWS);
  return {
    kind: 'diagnostics',
    source: language,
    rows: shown.map((d) => ({
      file: relPath,
      line: d.line,
      // `severity` is a fact, not a guess: `previewDiagnostics` keeps LSP
      // severity 1 only, because a warning is a linter's opinion and an edit
      // is not wrong for provoking one.
      severity: 'error' as const,
      message: d.text,
      // A column would have to be invented — `PreviewDiagnostic` has none —
      // so the field is absent and the row prints `file:line`.
      ...(d.code === undefined ? {} : { code: String(d.code) }),
    })),
    ...(found.length > shown.length ? { truncated: true } : {}),
  };
}
