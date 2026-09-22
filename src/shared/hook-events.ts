/**
 * The events a hook can be written for — the VALUE, so the surfaces that
 * offer them cannot be a hand-copy of a type nobody can iterate.
 *
 * `HookEvent` was a union in `types.ts` and the Settings tab kept its own
 * array beside it. TypeScript holds one direction only: `HOOK_EVENTS:
 * HookEvent[]` rejects a name that is not in the union, and says nothing
 * about a name the union has and the array lost. So a 22nd event would fire
 * from main, be honoured from a config file, and be unofferable in the one
 * place a user picks one — which is the feature removed, not guarded.
 *
 * Deriving the type FROM the array closes it at the compiler rather than in a
 * test: there is one list, and adding to it adds the event everywhere.
 *
 * Order is the lifecycle, not the alphabet: a reader scanning for "when does
 * this run" is reading a sequence.
 */
export const HOOK_EVENTS = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PostToolBatch',
  'Stop',
  'PreCompact',
  'PostCompact',
  'PermissionRequest',
  'PermissionDenied',
  'TaskCreated',
  'TaskCompleted',
  'SubagentStart',
  'SubagentEnd',
  'FileChanged',
  'CwdChanged',
  'ConfigChange',
  'InstructionsLoaded',
  'WorktreeCreate',
] as const;

export type HookEvent = (typeof HOOK_EVENTS)[number];
