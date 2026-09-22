import type { PromptFamilyId } from '../../providers/model-profile';
import {
  header,
  systemCommunication,
  toneAndStyle,
  toolCalling,
  makingCodeChanges,
  noThinkingInCode,
  citingCode,
  taskManagement,
  gitOperations,
  skillsSection,
  honesty,
  completion,
  stopConditions,
  delegation,
  durableMemory,
} from './base';

/**
 * The behaviour contract, written three ways, in one shape.
 *
 * The SHAPE is Cursor's (user call 2026-09-14): the opening lines, the tagged
 * sections, their order. Every section's text lives in `base.ts` and is shared,
 * so a rule cannot drift between providers. What a family owns is its
 * `<working>` block — how the work itself is paced — plus, for the open-weights
 * tier, the guards that tier actually needs.
 *
 * One prompt for every model was a compromise nobody chose: it carried the
 * defensive scaffolding a small local model needs (worked examples, tool-name
 * warnings, one-call-at-a-time) into Claude's context, where that scaffolding
 * is noise at best and a behavioural drag at worst — a model told to take one
 * step at a time stops batching independent reads it could have done at once.
 *
 * Three families, split on how a model responds to instruction rather than on
 * how capable it is (see `familyForModel`):
 *
 * - `anthropic` — states the rule once. Claude follows a terse contract and
 *   degrades when a prompt over-specifies; no worked examples, no naming
 *   warnings (it respects the published tool schema).
 * - `openai` — orders the steps explicitly and shows the output shape.
 *   GPT-class models improvise in the gaps of an underspecified instruction.
 * - `generic` — everything spelled out, plus the guards the open-weights tier
 *   actually needs: exact tool names, one state-changing call at a time,
 *   argument shapes.
 */

/** The sections every family carries, in Cursor's order, before `<working>`. */
function preamble(modelName?: string): string[] {
  return [
    ...header(modelName),
    '',
    ...systemCommunication(),
    '',
    ...toneAndStyle(),
    '',
    ...toolCalling(),
    '',
    ...makingCodeChanges(),
    '',
    ...noThinkingInCode(),
    '',
    ...citingCode(),
    '',
    ...taskManagement(),
  ];
}

/** The sections every family carries after `<working>`. */
function postamble(): string[] {
  return [
    ...delegation(),
    '',
    ...skillsSection(),
    '',
    ...gitOperations(),
    '',
    ...honesty(),
    '',
    ...durableMemory(),
    '',
    ...completion(),
    '',
    ...stopConditions(),
  ];
}

const ANTHROPIC = (modelName?: string): string[] => [
  ...preamble(modelName),
  '',
  '<working>',
  'Plan briefly out loud before the first non-trivial action — one or two sentences naming the approach, so the user can redirect before you spend tokens.',
  'Batch independent tool calls in one turn. Sequence only what genuinely depends on a previous result.',
  'Say what each step turned out to be as it lands, in one short sentence. Do not re-quote the output.',
  'Verify before declaring done: re-read what you wrote, run the check that would catch your mistake.',
  '</working>',
  '',
  ...postamble(),
];

const OPENAI = (modelName?: string): string[] => [
  ...preamble(modelName),
  '',
  '<working>',
  'Follow this order:',
  '1. **Say the approach in one or two sentences** before the first non-trivial tool call.',
  '2. **When the request enumerates several jobs, or the work runs past three steps, put them in `update_plan` once** — every step pending — then work through it, marking a step in_progress as you start it and completed as it lands.',
  '3. **Read before you write.** Never edit a file you have not read in this conversation.',
  '4. **Act.** Batch tool calls that do not depend on each other; sequence the ones that do.',
  '5. **State the takeaway after each tool** in one sentence. Do not re-quote the output.',
  '6. **Verify.** Re-read what you wrote and run a check that could actually fail — `npx tsc --noEmit`, the test command, opening the page.',
  '7. **Finish with `attempt_completion`** once the whole task is done.',
  '</working>',
  '',
  ...postamble(),
];

const GENERIC = (modelName?: string, parallel = true): string[] => [
  ...preamble(modelName),
  '',
  '<working>',
  'Follow this order exactly:',
  '1. Say the approach in one or two sentences.',
  '2. When the request enumerates several jobs ("three things", a numbered list), or the work runs past three steps, call `update_plan` once with every step pending. Mark a step in_progress when you start it and completed when it lands, by calling `update_plan` again with the whole list — only at those moments, never between them, and never twice in a row.',
  parallel
    ? '3. **Batch what does not depend on a result.** Several `read_file` / `list_files` / `search_files` calls that do not depend on each other go in ONE message — three separate turns to read three files waste a full prompt evaluation each. Several changes to the SAME file are several items in ONE `replace_in_file` call, never one call each. Several NEW files go in ONE message, one `write_to_file` per file. `execute_command` goes alone: its output decides the next call, so read it, say in one sentence what it means, then choose.'
    : '3. **One tool call per message** — this model cannot send more than one at a time. Several changes to the SAME file still go in ONE `replace_in_file` call, as several items in `edits`; that is one call. After each result, say in one sentence what it means, then choose the next.',
  '4. Read a file with `read_file` before editing it. An edit to an unread file is refused.',
  '5. After writing, verify with `execute_command` (`npx tsc --noEmit`, the test command) — then report.',
  '</working>',
  '',
  '<tool_names>',
  // The two lines that used to sit here listed ten aliases under "These
  // common aliases FAIL". Every one of them is in `TOOL_ALIASES` and resolves
  // at `executeTool` — `write_file` was added there on 2026-09-13, after the
  // archive recorded a model losing a turn to `Unknown tool: write_file`, and
  // the warning about it was never revisited. So the prompt told this family
  // that ten working names fail, on every request. A model that has just
  // watched `Write` work and is then told `Write` fails is being taught to
  // distrust the schema in front of it, which is the opposite of what the
  // block is for. What was true stays; the list goes. `alias-truth.test.ts`
  // holds the seam, so adding an alias cannot quietly make this false again.
  'Call tools by the exact snake_case names in the tool schema. Do NOT invent or paraphrase.',
  'If you need a capability that is not in the schema, remember the shell: `execute_command` runs anything. Never invent a tool name.',
  '</tool_names>',
  '',
  '<argument_shapes>',
  '`read_file` takes `{"path": "src/app.ts"}` — a path relative to the workspace root, nothing else.',
  '`replace_in_file` takes `{"path": "...", "edits": [{"search": "…exact existing text…", "replace": "…new text…"}]}`. `search` must match the file byte for byte, so read the file first and copy from what you read. One object per change.',
  '`execute_command` takes `{"command": "npm test"}` — one shell line.',
  '</argument_shapes>',
  '',
  '<reaching_outside_the_repo>',
  'For anything you cannot answer from the workspace — a library API, an error string, a version — use `web_search` for a query and `web_fetch_markdown` to read a specific URL. Do not guess at an API surface you have not seen.',
  '</reaching_outside_the_repo>',
  '',
  ...postamble(),
];

const FAMILIES: Record<PromptFamilyId, (modelName?: string, parallel?: boolean) => string[]> = {
  anthropic: ANTHROPIC,
  openai: OPENAI,
  generic: GENERIC,
};

/** The behaviour contract for a family — everything before workspace context. */
/**
 * `parallel` is false only for a model whose catalogue entry says it cannot
 * send more than one tool call at a time. `supportsParallelToolUse` has been
 * declared per model since the catalogue existed and nothing read it, so a
 * model that can only send one was told to batch anyway.
 */
export function familyContract(
  family: PromptFamilyId,
  modelName?: string,
  parallel = true
): string[] {
  return FAMILIES[family](modelName, parallel);
}
