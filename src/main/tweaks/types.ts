import type { AnalyzerVerdict, TweakDescriptor, TweakResult } from '@shared/types';

export interface AnalyzerContext {
  applied: boolean;
  available: boolean;
  unavailableReason?: string;
}

export interface TweakImplementation extends TweakDescriptor {
  apply: () => Promise<TweakResult>;
  revert: () => Promise<TweakResult>;
  /** Returns true if the tweak is currently applied. */
  check?: () => Promise<boolean>;
  /** Returns false + reason if this Windows install can't run this tweak. */
  isAvailable?: () => Promise<{ available: boolean; reason?: string }>;
  /** Optional smart-analyzer hook. When implemented, it overrides the
   *  default heuristic by inspecting live system state — e.g. pinging
   *  current DNS to decide whether `network.dns-cloudflare` is worth
   *  applying. Phase V.A ships only the default heuristic; per-tweak
   *  analyzers are added incrementally in V.B. */
  analyze?: (
    ctx: AnalyzerContext
  ) => Promise<{ verdict: AnalyzerVerdict; reason?: string }>;
}
