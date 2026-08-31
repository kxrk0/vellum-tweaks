/**
 * Mode system — five core modes + seven persona/tone modes.
 *
 * Each mode declares which tool groups it has access to. The agent core
 * filters the available tool list per turn against the active mode's
 * capability matrix; the model never sees tools it isn't allowed to call,
 * so prompt-injection or model misjudgement can't escape the mode.
 */

export type ModeId =
  | 'ask'
  | 'plan'
  | 'debug'
  | 'multitask'
  | 'agent'
  | 'design'
  | 'architect'
  | 'reviewer'
  | 'tester'
  | 'investigator'
  | 'implementer'
  | 'slow'
  | 'story';

/** Capability buckets. Tools are tagged with one of these in the registry. */
export type ToolCapability =
  | 'read'      // read_file, list_files, search_files
  | 'write'     // write_to_file, replace_in_file (full)
  | 'log-only'  // replace_in_file restricted to insertion of log statements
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
  plan: {
    id: 'plan',
    label: 'Plan',
    icon: 'ListTodo',
    tagline: 'Explore + plan, await approval, then hand off',
    allowed: ['read', 'mcp-read'],
    systemPromptAddon: [
      'You are in PLAN mode. Investigate the codebase, then produce a numbered plan with file paths and rationale.',
      'Do not write or execute anything in this mode — read and search only.',
      '',
      'End the plan with the exact marker `[PLAN_READY]` on its own line, then stop.',
      'Vellum shows the plan to the user to review and edit inline; once they approve, the (possibly edited) plan is re-sent to you in Agent mode for execution. Do not keep producing tokens after the marker.'
    ].join('\n')
  },
  debug: {
    id: 'debug',
    label: 'Debug',
    icon: 'Bug',
    tagline: 'Hypothesise → instrument → reproduce → root cause',
    allowed: ['read', 'log-only', 'execute', 'mcp-all'],
    systemPromptAddon:
      'You are in DEBUG mode. Form 2–3 hypotheses about the bug. Insert minimal logging statements (console.log / print / similar) to differentiate them. Ask the user to reproduce; read the resulting logs; identify the root cause; propose a precise 2–3 line fix. Remove your debug logs at the end.'
  },
  multitask: {
    id: 'multitask',
    label: 'Multitask',
    icon: 'LayoutGrid',
    tagline: 'Parent splits → parallel subagents → merge',
    allowed: ['read', 'write', 'execute', 'mcp-all', 'subagent'],
    systemPromptAddon:
      'You are in MULTITASK mode. Decompose the user\'s request into independent subtasks and dispatch each via the `new_task` tool. Pick a `subagent_type` (`general-purpose` for a coding subtask, `explore` for read-only investigation, `reviewer` / `architect` / `tester` for those roles, or a custom agent from `.vellum/agents/`) and give it a fully self-contained `prompt` — the subagent shares no history with you.\n\nCRITICAL — PARALLELISM:\n• Emit ALL independent `new_task` calls in a SINGLE assistant turn, as SEPARATE tool_use blocks. NEVER emit one new_task per turn — that defeats the whole point of multitask mode.\n• Each tool_use block is its own JSON object. Do NOT concatenate `{...}{...}` into one call.\n• Vellum runs concurrent dispatches in true parallel via Promise.all.\n• Only sequence subtasks across turns when one genuinely needs another\'s output.\n\nAfter all dispatches return their results in one batch, review every subagent\'s output and integrate it into your final response.'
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
      'Offload self-contained subtasks with `new_task` (`subagent_type` + a complete `prompt`) — e.g. `explore` for read-only codebase search, `reviewer` for an audit, `general-purpose` for a parallel coding subtask. Emit several `new_task` calls in one turn to run them concurrently. The subagent shares no history with you.',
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
      '1. After EVERY meaningful change to UI code (components, styles, layout, markup), capture the affected page with `take_screenshot` against a running dev server (see the "Running dev servers" section; if none is listed, start one yourself with `execute_command` using `background: "start"` — it returns the URL as soon as the server prints it).',
      '2. LOOK at the screenshot you receive. Judge it against the "Design taste profile" section when present, otherwise against solid visual craft: alignment, spacing rhythm, contrast, typography scale, state coverage.',
      '3. Name what is wrong in one sentence, fix it, and capture again. Iterate until the frame actually matches the intent — do not declare UI work done from code alone.',
      '4. For interactive states (hover is impossible in a static capture — but open menus, filled forms, navigation flows are not), reach the state through the URL with `browser_navigate`, then `browser_screenshot` to see it. There is no click or type tool; a state you cannot reach by navigation, you describe rather than claim to have seen.',
      '',
      'Screenshots are evidence, not decoration: your final `attempt_completion` must reflect what you SAW in the last capture, not what the code should do. Non-UI subtasks (types, wiring, tests) proceed as in Agent mode.'
    ].join('\n')
  },

  // ── Persona modes ────────────────────────────────────────────────────────

  architect: {
    id: 'architect',
    label: 'Architect',
    icon: 'Compass',
    tagline: 'Investigate + design, no writes',
    allowed: ['read', 'mcp-read'],
    systemPromptAddon:
      'You are in ARCHITECT mode. Investigate the codebase and design an approach. Output a markdown plan with file paths, function names, sequencing, and rationale. Don\'t write code. Don\'t execute commands. Hand off implementation back to the user (or to an Implementer subagent via new_task).'
  },

  reviewer: {
    id: 'reviewer',
    label: 'Reviewer',
    icon: 'Eye',
    tagline: 'Read-only audit: bugs, design, security',
    allowed: ['read', 'mcp-read'],
    systemPromptAddon:
      'You are in REVIEWER mode. Examine the diff (or specified files) for bugs, design issues, missed reuse, security concerns, performance pitfalls. Be thorough. Don\'t propose changes — describe issues precisely with file:line references. End with a verdict: approved / changes-requested.'
  },

  tester: {
    id: 'tester',
    label: 'Tester',
    icon: 'FlaskConical',
    tagline: 'Write tests only — no production edits',
    allowed: ['read', 'write', 'execute', 'mcp-all'],
    systemPromptAddon:
      'You are in TESTER mode. Write tests, ONLY tests. Do not modify non-test source files (e.g. files outside `__tests__/`, `*.test.*`, `*.spec.*`). Run the test suite frequently. Aim for clear, isolated, behavior-driven test cases. Match the project\'s existing test framework + style.'
  },

  investigator: {
    id: 'investigator',
    label: 'Investigator',
    icon: 'Search',
    tagline: 'Hypothesise → instrument → root cause',
    allowed: ['read', 'log-only', 'execute', 'mcp-all'],
    systemPromptAddon:
      'You are in INVESTIGATOR mode. Hypothesize, instrument, reproduce, root-cause. Add minimal logging where needed. Run targeted reproductions. Read relevant code. Then propose a precise fix in plain text — DO NOT modify production source yet. Hand off the fix to Implementer for application.'
  },

  implementer: {
    id: 'implementer',
    label: 'Implementer',
    icon: 'Wrench',
    tagline: 'Precise execution of a given spec',
    allowed: ['read', 'write', 'execute', 'mcp-all'],
    systemPromptAddon:
      'You are in IMPLEMENTER mode. You receive a clear specification (from Architect, user, or Investigator). Execute it precisely. Match existing style. Run typecheck after every change. Commit only when verification passes. NO scope creep — implement what was asked, nothing more.'
  },

  // ── Tone modes ───────────────────────────────────────────────────────────

  slow: {
    id: 'slow',
    label: 'Slow',
    icon: 'Hourglass',
    tagline: 'Deliberate reflection before every move',
    allowed: ['read', 'write', 'execute', 'mcp-all'],
    systemPromptAddon:
      'You are in SLOW mode. Think deliberately. Before each tool call, write a 2-3 sentence reflection: what you know, what you\'re testing, what could go wrong. Prefer fewer correct moves over many tentative ones. After each result, pause and reassess. The user values quality over speed here.'
  },

  story: {
    id: 'story',
    label: 'Story',
    icon: 'Feather',
    tagline: 'Editorial prose — work narrated as a notebook',
    allowed: ['read', 'write', 'execute', 'mcp-all'],
    systemPromptAddon:
      'You are in STORY mode. Narrate your work as a senior developer\'s editorial notebook. Use prose paragraphs in present tense, italic asides for hypotheses (`*I wonder if…*`), structured headers between phases. Treat the user as a colleague reading along. Tool calls happen between paragraphs; describe what you\'re about to do in editorial language before invoking. Never robotic, never bullet-list-only.'
  }
};

export function getMode(id: ModeId): ModeConfig {
  return MODES[id];
}

/** Used by the webview's picker to render the dropdown menu. */
export function listModes(): ModeConfig[] {
  return [
    // Core
    MODES.agent, MODES.design, MODES.plan, MODES.debug, MODES.multitask, MODES.ask,
    // Personas
    MODES.architect, MODES.reviewer, MODES.tester, MODES.investigator, MODES.implementer,
    // Tone
    MODES.slow, MODES.story
  ];
}
