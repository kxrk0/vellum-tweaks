import type { ContentBlock, Message } from '../providers/types';

/**
 * Cheap compaction pre-pass — shrink stale tool_result bodies WITHOUT an LLM
 * call. Old file dumps and command output dominate a long session's token
 * count but carry almost no decision value once the model has acted on them;
 * the decisions live in the assistant text, which this pass never touches.
 *
 * Pure and non-mutating: returns new message/block objects, sharing the
 * untouched ones.
 */

/** Keep this many leading characters of a pruned tool_result. */
const KEEP_CHARS = 400;
/** Bodies at or under this length aren't worth pruning. */
const MIN_PRUNE_CHARS = 700;

const marker = (dropped: number): string =>
  `\n…[pruned ${dropped} chars of stale tool output during compaction]`;

function pruneText(text: string): string {
  if (text.length <= MIN_PRUNE_CHARS) return text;
  return text.slice(0, KEEP_CHARS) + marker(text.length - KEEP_CHARS);
}

export interface PruneResult {
  messages: Message[];
  /**
   * Paths whose `read_file` result was clipped by this pass.
   *
   * The read-before-edit invariant is bookkeeping over the model's context:
   * it exists so an edit is never written from hallucinated content. Pruning
   * cuts a file dump to its first 400 characters, which removes exactly the
   * evidence the invariant stands on — while the tracker goes on reporting
   * the file as read. The model then builds a SEARCH block from memory, it
   * does not match, and three of those in a row trip the stuck detector.
   *
   * The caller hands these to FileStateTracker.forgetRead so the next edit
   * gets the cheap "read it first" refusal instead of a failing match.
   */
  forgottenReads: string[];
  /**
   * Skills whose `run_skill` result this pass clipped.
   *
   * Exactly the same shape as `forgottenReads`, and for the same reason:
   * `run_skill` RETURNS the skill text, so its result IS the protocol the
   * model was told to follow. `Agent.skillsLoaded` is add-only, and the write
   * gate opens for good once a skill is in it — its refusal says as much,
   * "This is asked once". The `vellum-design` body is 5,422 characters in
   * every archived load here, so the first prune cuts it to 400 while the Set
   * goes on vouching for it, and every later write to a covered path clears a
   * gate that is checking a fact nobody holds any more.
   *
   * The caller hands these back so the next covered write gets the cheap
   * "load it first" refusal instead of silently skipping the protocol.
   */
  forgottenSkills: string[];
}

/** Map tool_use_id → path for every `read_file` call in the history.
 *
 *  Only read_file: its result IS the file content, so clipping it is what
 *  costs the model its knowledge. A write's result is a short confirmation
 *  and the content came from the model's own message, which is never pruned. */
function readFilePathsById(messages: readonly Message[]): Map<string, string> {
  const byId = new Map<string, string>();
  for (const m of messages) {
    if (m.role !== 'assistant' || typeof m.content === 'string') continue;
    for (const b of m.content as ContentBlock[]) {
      if (b.type !== 'tool_use' || b.name !== 'read_file') continue;
      const p = (b.input as Record<string, unknown>)['path'];
      if (typeof p === 'string' && p) byId.set(b.id, p);
    }
  }
  return byId;
}

/** Map tool_use_id → skill id for every `run_skill` call in the history. */
function skillIdsById(messages: readonly Message[]): Map<string, string> {
  const byId = new Map<string, string>();
  for (const m of messages) {
    if (m.role !== 'assistant' || typeof m.content === 'string') continue;
    for (const b of m.content as ContentBlock[]) {
      if (b.type !== 'tool_use' || b.name !== 'run_skill') continue;
      const id = (b.input as Record<string, unknown>)['skill'];
      if (typeof id === 'string' && id) byId.set(b.id, id);
    }
  }
  return byId;
}

/** Every skill this slice of history loaded. Subtracted from the forgotten
 *  set the same way `readFilePaths` is: a skill loaded twice, once in the
 *  clipped region and once in a kept turn, is still legible. */
export function skillIds(messages: readonly Message[]): string[] {
  return [...new Set(skillIdsById(messages).values())];
}

/**
 * What a history says this session's skills are.
 *
 * `skillsRun` and `skillsLoaded` are fields on the Agent, so a REBUILT agent
 * starts with both empty while the replayed transcript still holds the
 * `run_skill` call and its body — and an agent is rebuilt on a model change,
 * a key change, eviction from the parked-session cache, and resuming a chat
 * after a restart. The skill's tools then vanish (`activeSkillTools` returns
 * nothing on an empty set, so the model is told a tool from its own
 * transcript does not exist), its turn-end checks stop running, and the write
 * gate asks again for a body that is right there.
 *
 * The two halves are not the same question, which is why they are returned
 * apart:
 *
 *   ran       the model ran the skill. That is what earns it the extra TOOLS
 *             and the turn-end checks, and clipping a transcript is no reason
 *             to revoke a capability.
 *
 *   legible   the body is still in the history, which is what the write gate
 *             stands on. A clipped result means the model no longer holds the
 *             protocol, so the gate must ask again — exactly the case
 *             `forgetSkill` exists for.
 *
 * "Legible" is read off the wrapper `formatSkillBody` puts around every body:
 * a clipped result keeps the opening tag and loses the close. A skill loaded
 * twice and clipped once is still legible, the same survivor rule the pruner
 * applies to a file read in two places.
 */
export function skillsVisibleIn(messages: readonly Message[]): {
  ran: string[];
  legible: string[];
} {
  const byId = skillIdsById(messages);
  if (byId.size === 0) return { ran: [], legible: [] };

  const legible = new Set<string>();
  for (const m of messages) {
    if (typeof m.content === 'string') continue;
    for (const b of m.content as ContentBlock[]) {
      if (b.type !== 'tool_result') continue;
      const id = byId.get(b.tool_use_id);
      if (!id) continue;
      const text =
        typeof b.content === 'string'
          ? b.content
          : b.content.map((c) => ('text' in c ? c.text : '')).join('');
      if (text.includes('</skill>')) legible.add(id);
    }
  }
  return { ran: [...new Set(byId.values())], legible: [...legible] };
}

/** Every path this slice of history read with `read_file`. Used to subtract
 *  the files that are still legible somewhere else before forgetting any. */
export function readFilePaths(messages: readonly Message[]): string[] {
  return [...new Set(readFilePathsById(messages).values())];
}

/** The newest `run_skill` result for each skill: the protocol the model is
 *  following now, as opposed to an earlier load of the same body. */
function latestSkillLoads(skills: ReadonlyMap<string, string>): Set<string> {
  const latest = new Map<string, string>();
  // Insertion order is history order, so the last write per skill wins.
  for (const [toolUseId, skillId] of skills) latest.set(skillId, toolUseId);
  return new Set(latest.values());
}

/**
 * @param skipTail — leave the last N messages untouched. The standalone
 *   tier-1 prune pass uses this so fresh tool output the model is still
 *   acting on is never clipped; the in-compaction call passes 0 because
 *   the tail is already excluded from the middle slice it receives.
 * @param opts.keepLatestSkillBodies — leave each skill's newest body whole.
 *   The tier-1 pass sets it. A skill body is not stale output: it is the
 *   protocol the rest of the task runs under, and clipping it re-armed the
 *   write gate, which made the model load the same 5 KB body again — three
 *   times in one measured deepseek-flash run, two extra model turns each —
 *   while the gate's refusal promised it would ask once. The summarising
 *   pass does not set it: its middle becomes a summary, the body really is
 *   gone, and the gate must ask again.
 */
export function pruneToolResults(
  messages: readonly Message[],
  skipTail = 0,
  opts: { keepLatestSkillBodies?: boolean } = {}
): PruneResult {
  const cut = skipTail > 0 ? Math.max(0, messages.length - skipTail) : messages.length;
  const readPaths = readFilePathsById(messages);
  const skills = skillIdsById(messages);
  const keptSkillLoads = opts.keepLatestSkillBodies ? latestSkillLoads(skills) : new Set<string>();
  const forgotten = new Set<string>();
  const forgottenSkill = new Set<string>();

  const out = messages.map((m, idx) => {
    if (idx >= cut) return m;
    if (m.role !== 'user' || typeof m.content === 'string') return m;
    let changed = false;
    const blocks = (m.content as ContentBlock[]).map((b) => {
      if (b.type !== 'tool_result') return b;
      if (keptSkillLoads.has(b.tool_use_id)) return b;
      const readPath = readPaths.get(b.tool_use_id);
      const skillId = skills.get(b.tool_use_id);
      const noteForgotten = (): void => {
        if (readPath) forgotten.add(readPath);
        if (skillId) forgottenSkill.add(skillId);
      };
      if (typeof b.content === 'string') {
        const pruned = pruneText(b.content);
        if (pruned === b.content) return b;
        changed = true;
        noteForgotten();
        return { ...b, content: pruned };
      }
      // Block-array results: prune text parts, drop image payloads (the
      // heaviest possible content, and stale screenshots have no reuse value).
      let blockChanged = false;
      const inner = b.content.map((c) => {
        if (c.type === 'text') {
          const pruned = pruneText(c.text);
          if (pruned !== c.text) {
            blockChanged = true;
            return { ...c, text: pruned };
          }
          return c;
        }
        blockChanged = true;
        return { type: 'text' as const, text: '[pruned stale image during compaction]' };
      });
      if (!blockChanged) return b;
      changed = true;
      noteForgotten();
      return { ...b, content: inner };
    });
    return changed ? { ...m, content: blocks } : m;
  });

  return {
    messages: out,
    forgottenReads: [...forgotten],
    forgottenSkills: [...forgottenSkill],
  };
}
