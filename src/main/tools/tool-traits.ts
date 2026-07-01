import type { Tool } from './types';
import type { ToolCapability } from '../agent/modes';

/**
 * Derived tool traits — parallel-safety and idempotency.
 *
 * Both default off, turning on only for genuinely side-effect-free reads
 * (`read` / `mcp-read`). An individual tool can override either trait via the
 * explicit `parallelSafe` / `idempotent` fields on its definition (e.g. a
 * read-capability tool that mutates a cache would set `parallelSafe: false`).
 *
 * Pure + electron-free so the agent's parallel-dispatch (Madde B) and
 * transient-retry (Madde E) paths can be unit-tested in isolation.
 */

const SIDE_EFFECT_FREE_CAPS: ReadonlySet<ToolCapability> = new Set<ToolCapability>([
  'read',
  'mcp-read',
]);

/**
 * True when the tool can run concurrently with sibling tool calls in the same
 * turn without racing them. Explicit `parallelSafe` wins; otherwise only
 * read-class tools are safe (writes / shell / interaction can race).
 */
export function isToolParallelSafe(tool: Pick<Tool, 'capability' | 'parallelSafe'>): boolean {
  if (tool.parallelSafe !== undefined) return tool.parallelSafe;
  return SIDE_EFFECT_FREE_CAPS.has(tool.capability);
}

/**
 * True when re-running the tool with identical input has the same effect (no
 * partial-application risk). Explicit `idempotent` wins; otherwise only
 * read-class tools default idempotent. Used to gate transient-error retry —
 * a write or shell command is never auto-retried.
 */
export function isToolIdempotent(tool: Pick<Tool, 'capability' | 'idempotent'>): boolean {
  if (tool.idempotent !== undefined) return tool.idempotent;
  return SIDE_EFFECT_FREE_CAPS.has(tool.capability);
}
