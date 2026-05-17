import type { AnalyzerVerdict } from '@shared/types';
import type { AnalyzerContext, TweakImplementation } from '../tweaks/types';
import { logger } from '../core/logger';

/**
 * Default verdict heuristic.
 *
 *   not available           → skip (carry the unavailable reason)
 *   applied                 → optimal (user has it; not in our way)
 *   not applied + recommended → recommended (apply it)
 *   not applied + not recommended → optimal (system already in default-good state)
 *
 * The "skip" verdict is exclusively used for unavailable tweaks; it tells
 * the renderer to hide the row from the improvements view rather than to
 * surface a dead recommendation.
 */
function defaultHeuristic(
  t: TweakImplementation,
  ctx: AnalyzerContext
): { verdict: AnalyzerVerdict; reason?: string } {
  if (!ctx.available) {
    return { verdict: 'skip', reason: ctx.unavailableReason };
  }
  if (ctx.applied) {
    return { verdict: 'optimal' };
  }
  if (t.recommended === true) {
    return {
      verdict: 'recommended',
      reason: t.warning ? undefined : 'Sistem için Vellum bunu öneriyor.'
    };
  }
  return { verdict: 'optimal' };
}

/**
 * Compute a verdict for a single tweak. Calls the tweak's own analyze()
 * hook when present; otherwise falls back to the default heuristic. Hook
 * failures degrade silently to the heuristic so the analyzer can never
 * brick the IPC payload.
 */
export async function computeVerdict(
  t: TweakImplementation,
  ctx: AnalyzerContext
): Promise<{ verdict: AnalyzerVerdict; reason?: string }> {
  if (t.analyze) {
    try {
      return await t.analyze(ctx);
    } catch (e) {
      logger.warn(
        `analyze(${t.id}) threw — falling back to default heuristic:`,
        e instanceof Error ? e.message : String(e)
      );
    }
  }
  return defaultHeuristic(t, ctx);
}
