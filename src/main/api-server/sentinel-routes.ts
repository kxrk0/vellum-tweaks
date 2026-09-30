import type { SentinelDismissReason, SentinelSaveResult, SentinelSource, SentinelView } from '@shared/types';

/**
 * The sentinel a runner exposes: the same goal, answers and proposals the
 * desktop's has, kept by a machine that stays on — so a patrol happens at
 * three in the morning with the laptop shut. Typed here, narrowly, so the
 * server does not import the sentinel (and with it the fleet) to route it.
 *
 *   GET  /v1/sentinel                          → SentinelView
 *   POST /v1/sentinel                          → SentinelView  (body: config; 400 with the reason)
 *   POST /v1/sentinel/patrol                   → SentinelView
 *   POST /v1/sentinel/unmute                   → SentinelView  (body: { source })
 *   POST /v1/sentinel/proposals/:id/start      → SentinelView  (body: edit, optional; 409 with the reason)
 *   POST /v1/sentinel/proposals/:id/dismiss    → SentinelView  (body: { reason })
 */
export interface ServedSentinel {
  view(): SentinelView;
  save(raw: unknown): SentinelSaveResult;
  patrol(): Promise<SentinelView>;
  /** `edit` is what the user changed first (`SentinelProposalEdit`), checked by the sentinel. */
  start(id: string, edit?: unknown): Promise<SentinelView>;
  dismiss(id: string, reason: SentinelDismissReason): SentinelView;
  unmute(source: SentinelSource): SentinelView;
}

export type SentinelRoute =
  | { kind: 'view' }
  | { kind: 'patrol' }
  | { kind: 'unmute' }
  | { kind: 'start'; id: string }
  | { kind: 'dismiss'; id: string };

/** Which sentinel route a path names, or null for one it does not. */
export function sentinelRoute(path: string): SentinelRoute | null {
  if (path === '/v1/sentinel') return { kind: 'view' };
  if (path === '/v1/sentinel/patrol') return { kind: 'patrol' };
  if (path === '/v1/sentinel/unmute') return { kind: 'unmute' };
  const m = /^\/v1\/sentinel\/proposals\/([^/]+)\/(start|dismiss)$/.exec(path);
  if (!m) return null;
  const id = decodeURIComponent(m[1]!);
  return m[2] === 'start' ? { kind: 'start', id } : { kind: 'dismiss', id };
}

/** A runner's work comes back as a pull request; its own checkout is where
 *  the next task starts from, so nothing is merged into it. */
export const RUNNER_MERGE_REFUSAL =
  'A runner does not merge into its own checkout — its work comes back as a pull request. Choose "Open a pull request" or "Leave it for me".';
