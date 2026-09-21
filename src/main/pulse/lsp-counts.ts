import type { PulseLsp } from '@shared/types';
import type { DiagnosticsAnswer } from '../ipc/problems-mention';

/**
 * The workspace's diagnostics for a Pulse snapshot, or null when nobody
 * looked.
 *
 * `DiagnosticsBridge.collect()` already separates the two — `answered: false`
 * is a timeout, a destroyed window, or no editor listening — and says why in
 * its own doc: "Nobody answered is not the code is fine". Folding both into
 * four zeros erases exactly that, and `/pulse` puts the result in the model's
 * prompt, so the erasure is a claim about the code rather than a blank cell.
 *
 * The same call `previewDiagnostics` makes about null against `[]`, and
 * `cacheReadTokens` about undefined against 0.
 */
export function countDiagnostics(answer: DiagnosticsAnswer): PulseLsp | null {
  if (!answer.answered) return null;
  const out: PulseLsp = { errors: 0, warnings: 0, info: 0, hints: 0 };
  for (const m of answer.markers) {
    switch (m.severity) {
      case 'error': out.errors += 1; break;
      case 'warning': out.warnings += 1; break;
      case 'info': out.info += 1; break;
      case 'hint': out.hints += 1; break;
      // A severity this build does not know is not silently an error: the
      // marker came from a language server, and miscounting it would be the
      // same wrong fact one level down.
      default: break;
    }
  }
  return out;
}
