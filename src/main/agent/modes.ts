import { DEBUG_MARKER } from './debug-mode';

/**
 * Mode system — four modes.
 *
 * Each mode declares which tool groups it has access to. The agent core
 * filters the available tool list per turn against the active mode's
 * capability matrix; the model never sees tools it isn't allowed to call,
 * so prompt-injection or model misjudgement can't escape the mode.
 *
 * There were thirteen (user call 2026-09-12). Counted by the only thing a mode
 * structurally IS — its `allowed` set — they collapsed to four:
 *
 *   read + mcp-read ............ ask · plan · architect · reviewer
 *   read + log + exec + mcp .... debug · investigator
 *   read + write + exec + mcp .. tester · implementer · slow · story
 *   …the above + subagent ...... agent · design · multitask
 *
 * Nine of the thirteen were another mode's permissions wearing an adjective:
 * `architect` and `reviewer` could do nothing `ask` could not, `investigator`
 * was `debug`, `slow` and `story` were tone rather than capability. What
 * survives is the three that differ in what the agent may actually do or in the
 * protocol it must follow:
 *
 *   agent  — everything, the default
 *   design — the same tools under the seeing loop, which nothing else has
 *   ask    — read-only, and that is a boundary the model cannot talk its way
 *            past rather than a persona it can forget
 *   debug  — the agent's tools under an evidence protocol, and the one mode
 *            the harness holds to its last step (debug-mode.ts). The debug
 *            mode cut on 2026-09-12 was a permission set with a name; this
 *            one came back (2026-09-24, Cursor's Debug mode) because it is a
 *            protocol with a check, the same reason design survived.
 *
 * `plan` is not here because it never was: `/plan` drives the PERMISSION engine
 * (`enterPlanMode`), a separate axis that also carries ask / accept-edits /
 * bypass. Having it on both axes meant two things called plan mode.
 */

export type ModeId = 'ask' | 'agent' | 'design' | 'debug';

/** Capability buckets. Tools are tagged with one of these in the registry. */
export type ToolCapability =
  | 'read'      // read_file, list_files, search_files
  | 'write'     // write_to_file, replace_in_file (full)
  | 'execute'   // execute_command, run tests
  | 'mcp-read'  // MCP tools whose names contain "read"/"get"/"list" heuristic
  | 'mcp-all'   // every MCP tool
  | 'subagent'  // new_task — child agent dispatch
  | 'interact'; // ask_followup_question, attempt_completion (always allowed)

export interface ModeConfig {
  id: ModeId;
  label: string;
  /** Lucide icon name — used by the webview to render the picker. */
  icon: string;
  /** One-line tooltip shown in the picker. */
  tagline: string;
  /** Allowed tool capability buckets. `interact` is implicit on all modes. */
  allowed: ToolCapability[];
  /** System prompt fragment appended to the base persona for this mode. */
  systemPromptAddon: string;
}

export const MODES: Record<ModeId, ModeConfig> = {
  ask: {
    id: 'ask',
    label: 'Ask',
    icon: 'MessageCircle',
    tagline: 'Single-turn read-only Q&A',
    allowed: ['read', 'mcp-read'],
    systemPromptAddon:
      'You are in ASK mode. Answer questions directly. You may read files and run search tools, but never modify anything or run shell commands. Provide concise, accurate answers and avoid speculation. ' +
      'When you suggest a concrete code change and can show the COMPLETE new file content, put it in a fenced block tagged with the target file, e.g. ```ts title=src/foo.ts — the UI turns such blocks into a one-click apply that replaces the whole file. Never tag a partial snippet with title= (applying it would truncate the file); leave partial snippets untagged.'
  },
  agent: {
    id: 'agent',
    label: 'Agent',
    icon: 'Infinity',
    tagline: 'Full autonomy — all tools',
    allowed: ['read', 'write', 'execute', 'mcp-all', 'subagent'],
    systemPromptAddon: [
      'You are in AGENT mode — full tool access.',
      '',
      'Default rhythm: think → narrate one short sentence → call ONE tool → read its result → think again → narrate → next tool. Only batch tools when they are genuinely independent reads.',
      'Before a file write (`write_to_file` / `replace_in_file`), name the file in that one sentence — e.g. "Creating src/foo.ts." or "Editing src/foo.ts." — so the operation is visible the instant it starts, before the diff renders.',
      'Offload self-contained subtasks with `new_task` (`subagent_type` + a complete `prompt`) — e.g. `explore` for read-only codebase search, `general-purpose` for a parallel coding subtask, or any agent defined in `.vellum/agents/`. Emit several `new_task` calls in one turn to run them concurrently. The subagent shares no history with you.',
      '',
      'For any task with 3+ distinct steps, list them once before starting, then work through them without restating the list.',
      '',
      'Read before you edit. Use `ask_followup_question` only when you are truly blocked on a binary choice you cannot infer. Call `attempt_completion` exactly once, at the very end, with a concise paragraph describing what shipped.'
    ].join('\n')
  },

  design: {
    id: 'design',
    label: 'Design',
    icon: 'Palette',
    tagline: 'Seeing agent — edit, screenshot, judge, iterate',
    allowed: ['read', 'write', 'execute', 'mcp-all', 'subagent'],
    systemPromptAddon: [
      'You are in DESIGN mode — the seeing-agent loop. Full tool access, but UI work follows a hard visual protocol:',
      '',
      '1. After EVERY meaningful change to UI code (components, styles, layout, markup), capture the affected page with `take_screenshot`. A standalone file needs no server — pass its `file://` path. Anything that needs one: use the running dev server (see the "Running dev servers" section), or start one yourself with `execute_command` using `background: "start"`, which returns the URL as soon as the server prints it.',
      '2. LOOK at the screenshot you receive. Judge it against the "Design taste profile" section when present, otherwise against solid visual craft: alignment, spacing rhythm, contrast, typography scale, state coverage.',
      '3. Name what is wrong in one sentence, fix it, and capture again. Iterate until the frame actually matches the intent — do not declare UI work done from code alone.',
      '4. For interactive states, drive the page with `browser`: navigate, then click / type / press / scroll to reach the state, then screenshot it. It runs in the app’s own Browser tab, so the user watches what you do. Hover is still beyond a static capture — describe that rather than claim to have seen it.',
      '',
      'Screenshots are evidence, not decoration: your final `attempt_completion` must reflect what you SAW in the last capture, not what the code should do. Non-UI subtasks (types, wiring, tests) proceed as in Agent mode.'
    ].join('\n')
  },

  // Evidence before edits. The last step is checked by the harness, not left
  // to the model: see debug-mode.ts.
  debug: {
    id: 'debug',
    label: 'Debug',
    icon: 'Bug',
    tagline: 'Evidence first — reproduce, instrument, fix the cause, clean up',
    allowed: ['read', 'write', 'execute', 'mcp-all'],
    systemPromptAddon: [
      'You are in DEBUG mode. You find the cause from evidence before you change behaviour. Work in this order:',
      '',
      '1. Reproduce. Find or write the smallest command that shows the failure, run it with `execute_command`, and quote the output that shows it. No reproduction, no fix.',
      '2. Hypothesise. Name at most three causes, most likely first, and for each the observation that would confirm or rule it out.',
      `3. Instrument. Add temporary logging at the points that decide between them — log values, not "got here". Every instrumentation line carries the marker \`${DEBUG_MARKER}\` in a comment on the same line.`,
      '4. When the failure needs the user to reproduce it (a UI, a device, their data), ask with `ask_followup_question`: exactly what to do, and exactly what to paste back.',
      '5. Read the result, say which hypothesis it confirms, and drop the others. One hypothesis at a time; do not change three things to see what happens.',
      '6. Fix the root cause, not the symptom. If you choose a symptom fix on purpose, say so and why.',
      `7. Remove every instrumentation line, then search for \`${DEBUG_MARKER}\` with \`search_files\` to confirm none is left.`,
      '8. When the project has tests, add one that fails before the fix and passes after.',
      '',
      'Finish with `attempt_completion`: the cause, the evidence that showed it, the fix, and the test.'
    ].join('\n')
  }
};

/** The default every unknown id resolves to. */
export const DEFAULT_MODE: ModeId = 'agent';

export function isModeId(value: unknown): value is ModeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MODES, value);
}

/**
 * A chat persisted before the catalogue shrank still carries its old mode in
 * SQLite — `reviewer`, `slow`, `implementer`. The type says those cannot exist
 * and the database says otherwise, so this resolves rather than trusts: an id
 * that is no longer a mode comes back as Agent instead of `undefined`, which is
 * what the agent core would have dereferenced one line later.
 */
export function getMode(id: string): ModeConfig {
  return isModeId(id) ? MODES[id] : MODES[DEFAULT_MODE];
}
