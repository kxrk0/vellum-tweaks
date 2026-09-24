import { logger } from '../core/logger';
import { randomUUID } from 'node:crypto';
import { isMcpToolName } from '../tools/mcp-bridge';
import type { BrowserWindow } from 'electron';
import { Agent } from './agent';
import { FileStateTracker } from './file-state-tracker';
import type { AgentDeps } from './agent';
import type { Message } from '../providers/types';
import { getMode, type ModeConfig, type ModeId } from './modes';
import { toolsForMode } from '../tools/registry';
import { loadAgentDefs, resolveAgent } from './agent-defs';
import { resolveFastModel } from '../providers/fast-model';
import { IPC } from '@shared/ipc-channels';
import type { SubagentSummary } from '@shared/types';

export interface SubagentSession {
  id: string;
  /** The `new_task` tool_use id that spawned this subagent (when known). */
  parentToolId?: string;
  /** The resolved subagent_type (agent-definition name). */
  agentType: string;
  prompt: string;
  /** Underlying mode the agent ran in (drives tool capabilities). */
  mode: ModeId;
  /** Model the subagent actually ran on. */
  model: string;
  status: 'pending' | 'running' | 'completed' | 'aborted' | 'error';
  result?: string;
  error?: string;
  startedAt: number;
  endedAt?: number;
  agent?: Agent;
}

/**
 * Last assistant text in a history, scanning back. Fallback for a subagent that
 * answered in prose and ended on `end_turn` WITHOUT calling attempt_completion —
 * otherwise its real answer is lost and the parent gets "no explicit result".
 */
/**
 * Narrow a subagent's tool list to its def's allowlist, keeping the tools that
 * end a turn.
 *
 * `interact` survives the allowlist the same way it survives the mode filter in
 * `toolsForMode`: `attempt_completion` and `ask_followup_question` are how a
 * turn ENDS, not things the agent does to the workspace. The built-in `explore`
 * def lists four read tools and its own instructions tell it to "finish with
 * attempt_completion" — which a plain name filter removed, so the most
 * dispatched subagent in the app was told to call a tool it did not have.
 * Every custom agent in `.vellum/agents/` that names `tools:` had the same hole.
 *
 * An empty allowlist means "everything the mode allows", unchanged.
 */
/**
 * The deps a CHILD runs on.
 *
 * `dispatch` used to build this inline as `{ ...parentDeps, … }`, and the
 * spread is right for nearly everything: the workspace, the terminal, the diff
 * queue, CLAUDE.md, the rules and the secrets all belong to the machine and
 * the folder, not to the agent. Two do not.
 *
 *   fileStateTracker  is the read-before-edit invariant's memory, and a child
 *                     is a fresh agent that has read nothing. Sharing the
 *                     parent's would let it edit a file on the strength of a
 *                     read that happened in someone else's context, which is
 *                     the guess the invariant exists to prevent. Sharing none
 *                     is worse: the gate reads `ctx.fileStateTracker &&
 *                     !hasBeenRead(…)`, so an absent tracker is not a refusal,
 *                     it is no gate — and `general-purpose` declares
 *                     `tools: []`, which means every write tool the mode
 *                     permits. Neither the desktop factory nor the REPL's
 *                     passed one, so that is what every child had.
 *
 *   compactor         is BOUND to an agent: `compact()` rewrites
 *                     `deps.agent`'s history. A child that inherited the
 *                     parent's and hit 75% would compact the PARENT from
 *                     inside its own loop. `dispatch` gives it one of its own
 *                     after the agent exists.
 */
export function childDeps(
  parentDeps: AgentDeps,
  over: {
    provider: AgentDeps['provider'];
    apiKey: string;
    model: string;
    mode: ModeConfig;
    tools: AgentDeps['tools'];
    id: string;
    /** The child's own dispatcher, when it may nest (see NestedDispatch).
     *  Absent: the child cannot dispatch at all. */
    subagentManager?: SubagentManager;
  }
): AgentDeps {
  return {
    ...parentDeps,
    provider: over.provider,
    apiKey: over.apiKey,
    model: over.model,
    mode: over.mode,
    tools: over.tools,
    // A fresh agent has read nothing.
    fileStateTracker: new FileStateTracker(),
    // Bound to the parent; `dispatch` builds the child its own.
    compactor: undefined,
    // Fresh, isolated history — no persistence; a dispatcher only when the
    // caller built it one for this depth.
    chatPersistence: undefined,
    currentChatId: `subagent-${over.id}`,
    subagentManager: over.subagentManager,
  };
}

export function narrowToolsForAgent<T extends { capability: string; definition: { name: string } }>(
  tools: readonly T[],
  allowlist: readonly string[]
): T[] {
  if (allowlist.length === 0) return [...tools];
  const allow = new Set(allowlist);
  return tools.filter((t) => t.capability === 'interact' || allow.has(t.definition.name));
}

/**
 * The tools a dispatched child may hold.
 *
 * Three filters, and the third is the one that was missing. `dispatch` built
 * this from `toolsForMode(mode, mcp)` — the REGISTRY — and a host's own
 * removals live in the parent's `AgentDeps.tools`, so the narrowing went
 * around them. Measured on the CLI, which strips three: the parent runs with
 * 14 of the registry's 17, and a dispatched `general-purpose` child came back
 * with all three revived — `search_code`, `take_screenshot`, `browser`. Two of
 * those cannot work in a terminal at all, and `browser`'s own refusal names
 * `take_screenshot` as the way round it, which cannot work there either.
 * `explore` got `search_code` back, the one tool the CLI removed BECAUSE the
 * model kept taking it as the exit from a failed `search_files`.
 *
 * Intersecting with the parent cannot narrow a mode by accident: only `agent`
 * and `design` carry `new_task`, and both carry the whole registry, so what
 * the parent is missing is exactly what its host took away.
 *
 * MCP tools are the exception and have to be. They are merged per TURN in
 * `agent.ts` — `[...deps.tools, ...mcpTools, ...activeSkillTools()]` — so they
 * are never in `deps.tools`, and intersecting on the name alone would drop
 * every one of them from every child.
 */
export function toolsForChild<T extends { capability: string; definition: { name: string } }>(
  modeTools: readonly T[],
  parentTools: readonly T[],
  allowlist: readonly string[],
  allowDispatch = false
): T[] {
  const host = new Set(parentTools.map((t) => t.definition.name));
  const available = modeTools.filter(
    (t) =>
      (allowDispatch || t.capability !== 'subagent') &&
      (host.has(t.definition.name) || isMcpToolName(t.definition.name))
  );
  return narrowToolsForAgent(available, allowlist);
}

/**
 * How deep dispatch goes, and what a nested dispatch may be.
 *
 * The top agent dispatches children; a child may dispatch grandchildren; a
 * grandchild may not. Two levels is what a real split needs — a worker that
 * sends a scout ahead of itself — and a third only multiplies spend and
 * transcripts nobody reads.
 *
 * A nested dispatch is read-only (every tool it would hold reads, or ends the
 * turn): two agents writing the same tree from inside one parent's turn is a
 * merge nobody reviews. And it is budgeted per child, so a child that
 * delegates everything runs out rather than fanning out.
 */
export const MAX_SUBAGENT_DEPTH = 2;
export const NESTED_DISPATCH_BUDGET = 4;
const READ_ONLY_CAPABILITIES = new Set(['read', 'mcp-read', 'interact']);

/** Whether a tool list only reads — what a nested dispatch is allowed to be. */
export function isReadOnlyToolSet(tools: readonly { capability: string }[]): boolean {
  return tools.every((t) => READ_ONLY_CAPABILITIES.has(t.capability));
}

/** What a child that may nest is told about it, beside its own instructions. */
export function nestedDispatchNote(budget: number): string {
  return (
    `You may dispatch up to ${budget} read-only subagents of your own with new_task (explore) ` +
    'for a survey you would otherwise do inline. They cannot write or run commands, and ' +
    'they cannot dispatch further. Do any writing yourself.'
  );
}

/** The one list of sessions a whole dispatch tree shares, so the renderer is
 *  told about every level at once rather than each manager overwriting it. */
class SubagentRegistry {
  readonly sessions = new Map<string, SubagentSession>();
  constructor(private readonly mainWindow: BrowserWindow) {}

  broadcast(toSummary: (s: SubagentSession) => SubagentSummary): void {
    if (this.mainWindow.isDestroyed()) return;
    this.mainWindow.webContents.send(IPC.Subagents.Update, Array.from(this.sessions.values()).map(toSummary));
  }
}

/** Where a manager sits in the tree. The top one is depth 0. */
interface DispatchScope {
  depth: number;
  registry: SubagentRegistry;
  /** Dispatches left, for a nested manager; null means unlimited (the top). */
  budget: { left: number } | null;
}

/**
 * A def's instructions, plus what this host could not give it.
 *
 * A def names its tools twice — in `tools:` and in the prose of
 * `instructions` — and the prose cannot know which host it will run on.
 * `explore` says "Use `search_code` when the request describes behaviour",
 * which on the CLI invites a call to a tool that is not there. Comparing the
 * DECLARED list against the GRANTED one says it exactly, with no scanning of
 * the prose, and it covers a user's own `.vellum/agents/*.md` the same way.
 *
 * A def that declares nothing takes the whole permitted set, so there is
 * nothing it asked for and did not get.
 */
export function instructionsForChild(
  def: { instructions: string; tools: readonly string[] },
  grantedNames: readonly string[]
): string {
  const granted = new Set(grantedNames);
  const missing = def.tools.filter((name) => !granted.has(name));
  if (missing.length === 0) return def.instructions;
  return (
    `${def.instructions}\n\nNot available in this session: ${missing.join(', ')}. ` +
    `Do not call ${missing.length === 1 ? 'it' : 'them'} — work with the tools you have.`
  );
}

/**
 * What a finished child amounts to, for the parent and for the row.
 *
 * The explicit attempt_completion result wins; the last prose is the
 * fallback so a child that just answered keeps its work. A child that
 * produced nothing AND reported an error is a FAILURE — the parent is told
 * why, so it can pick another model or do the work itself, instead of
 * reading "no explicit result" and guessing.
 */
export function subagentOutcome(input: {
  name: string;
  completionResult?: string;
  lastText?: string;
  lastError?: string;
}): { status: 'completed' | 'error'; result?: string; error?: string; message: string } {
  const result = joinReport(input.completionResult, input.lastText);
  if (result) return { status: 'completed', result, message: result };
  if (input.lastError) {
    return {
      status: 'error',
      error: input.lastError,
      message: `Subagent "${input.name}" failed before producing anything: ${input.lastError}`,
    };
  }
  return { status: 'completed', message: `Subagent "${input.name}" finished with no explicit result.` };
}

/**
 * The report is the sign-off AND the prose before it. A weak model writes the
 * file list as narration and then signs off with "Listed and described all
 * source files" — a sentence about the report, not the report — and the
 * parent, handed only the sentence, dispatched the same survey fifty times
 * (gemma4, eval delegate-survey, 2026-09-02). Keep whichever exists; when
 * both do and the prose is not already inside the sign-off, send both.
 */
export function joinReport(completion?: string, prose?: string): string | undefined {
  const a = completion?.trim();
  const b = prose?.trim();
  if (!a) return b || undefined;
  if (!b || a.includes(b)) return a;
  return `${b}\n\n${a}`;
}

export function lastAssistantText(history: readonly Message[]): string | undefined {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (!m || m.role !== 'assistant') continue;
    if (typeof m.content === 'string') {
      const t = m.content.trim();
      if (t) return t;
      continue;
    }
    const text = m.content
      .filter((b) => b.type === 'text')
      .map((b) => (b as { text?: string }).text ?? '')
      .join('')
      .trim();
    if (text) return text;
  }
  return undefined;
}

/**
 * What a dispatch amounted to.
 *
 * It used to be a bare string, failures included, and `new_task` wrapped
 * whatever came back in `{ content }` — so a five-minute timeout, a crashed
 * child and a misspelled agent type all reached the parent as SUCCESSFUL tool
 * results. Every guard in the loop reads `isError`: the stuck detector's
 * same-shape tier, the turn recap, the tool-reliability metric. A parent could
 * reword and re-dispatch a timing-out child three times without one of them
 * firing.
 *
 * `message` is what the parent reads either way — the report, or the failure
 * with whatever partial work was salvaged from it.
 */
export interface SubagentDispatchResult {
  ok: boolean;
  message: string;
  /** Why it failed, for the caller deciding how to count it. `aborted` is the
   *  user stopping the turn, which is not the tool failing. */
  reason?: 'timeout' | 'error' | 'unknown-type' | 'unavailable' | 'aborted';
  /** External content the child read (see `untrusted-sources.ts`). Its report
   *  can carry that content's instructions into the parent, so the parent's
   *  egress gate must arm as if it had read the page itself. */
  untrustedSource?: string;
}

/**
 * A `model` that names an AGENT is the type repeated, not a model.
 *
 * `new_task` declares `subagent_type` and `model` side by side and the second
 * reads "`inherit` (default), `fast`, or a literal model id for the active
 * provider". A model put the TYPE in it; dispatch took the override verbatim,
 * and this machine's audit log holds what came back:
 *
 *   {"provider":"ollama","model":"general-purpose",
 *    "chatId":"subagent-5f3a33bc-…","status":"error",
 *    "errorKind":"model-not-found"}
 *
 * A whole dispatch spent to be told the model does not exist — the child never
 * ran, and the parent got a failure it could do nothing with.
 *
 * No real model id is an agent name, so the repeat is recognisable with
 * certainty; and even where someone named a custom agent after a model,
 * inheriting the parent's is a turn that WORKS against one that cannot. This
 * is what `tool-aliases.ts` and `repairNearMissFields` do one level up, where
 * the wrong thing is the key rather than the value.
 *
 * `inherit` and `fast` are the schema's own words and survive an agent that
 * happens to share the name: they are resolved below, and taking the keyword
 * away from the caller would be a second bug for the same reason.
 */
export function sanitizeModelOverride(
  override: string | undefined,
  defs: readonly { name: string }[]
): string | undefined {
  const wanted = override?.trim();
  if (!wanted) return undefined;
  if (wanted === 'inherit' || wanted === 'fast') return wanted;
  const lower = wanted.toLowerCase();
  // `default` is the schema's own word for inherit ("`inherit` (default)"),
  // and gpt-oss:120b sent it as a model id: Ollama answered 404 for a model
  // called "default" (eval, 2026-09-25).
  if (lower === 'default') return undefined;
  return defs.some((d) => d.name.toLowerCase() === lower) ? undefined : wanted;
}

/**
 * A literal model id the ACTIVE provider does not know is dropped for the
 * parent's model — the rule above, for a value that is not an agent name but
 * is not this provider's model either. The same eval run sent `gpt-4` to a
 * subagent on Ollama Cloud, and the child died before it produced anything.
 * The parent's own model always stands; a model the provider has not listed
 * (a live catalogue not yet fetched) inherits, which is a turn that works.
 */
export function modelKnownTo(
  provider: { models: readonly { id: string }[]; metaFor?: (id: string) => unknown },
  model: string,
  parentModel: string
): boolean {
  if (model === parentModel) return true;
  if (provider.metaFor) return provider.metaFor(model) !== undefined;
  return provider.models.some((m) => m.id === model);
}

/**
 * SubagentManager — Claude-Code-style child-agent dispatch.
 *
 * `dispatch(subagentType, prompt)` resolves the named agent definition (a
 * mode + tool allowlist + model + extra instructions), spins up an isolated
 * `Agent` for it (fresh history, no chat persistence, no nested dispatch),
 * forwards that child's full AgentEvent stream to the renderer (tagged with
 * the subagent id, so the UI can show a live transcript), runs it to its
 * `attempt_completion`, and returns that result. Several dispatches run
 * concurrently when the parent emits multiple `new_task` calls in one turn.
 */
export class SubagentManager {
  private readonly timeoutMs = 5 * 60 * 1000;
  private readonly scope: DispatchScope;

  constructor(
    private parentAgentDepsFactory: () => AgentDeps,
    private mainWindow: BrowserWindow,
    scope?: DispatchScope
  ) {
    this.scope = scope ?? { depth: 0, registry: new SubagentRegistry(mainWindow), budget: null };
  }

  private get sessions(): Map<string, SubagentSession> {
    return this.scope.registry.sessions;
  }

  /**
   * @param parentSignal the dispatching TURN's abort signal. A child is
   * awaited inside the parent's tool loop, so without this Stop reached the
   * parent and nothing else: the child kept streaming, kept writing files —
   * auto-applied, since bypass-permissions is the default mode — and kept
   * spending until its own five-minute timeout, with the parent's turn parked
   * behind it the whole time.
   */
  async dispatch(
    subagentType: string,
    prompt: string,
    modelOverride?: string,
    parentToolId?: string,
    parentSignal?: AbortSignal
  ): Promise<SubagentDispatchResult> {
    const seen: { agent?: Agent } = {};
    const result = await this.runChild(seen, subagentType, prompt, modelOverride, parentToolId, parentSignal);
    const source = seen.agent?.externalSourceThisTurn ?? null;
    return source ? { ...result, untrustedSource: `a subagent that read ${source}` } : result;
  }

  private async runChild(
    seen: { agent?: Agent },
    subagentType: string,
    prompt: string,
    modelOverride?: string,
    parentToolId?: string,
    parentSignal?: AbortSignal
  ): Promise<SubagentDispatchResult> {
    if (parentSignal?.aborted) {
      return {
        ok: false,
        reason: 'aborted',
        message: `Subagent "${subagentType}" was not started: the turn that asked for it was stopped.`,
      };
    }
    let parentDeps: AgentDeps;
    try {
      parentDeps = this.parentAgentDepsFactory();
    } catch (e) {
      return {
        ok: false,
        reason: 'unavailable',
        message: `Subagent dispatch unavailable: ${e instanceof Error ? e.message : String(e)}`,
      };
    }

    const workspaceRoot = parentDeps.workspace?.getRoot?.() ?? null;
    const defs = await loadAgentDefs(workspaceRoot);
    const def = resolveAgent(subagentType, defs);
    if (!def) {
      return {
        ok: false,
        reason: 'unknown-type',
        message: `Unknown subagent_type "${subagentType}". Available: ${defs.map((d) => d.name).join(', ')}.`,
      };
    }

    const id = randomUUID();
    const baseMode: ModeConfig = getMode(def.mode);

    // Model resolution: per-call override > def.model > inherit.
    // `fast` → cheapest/fastest model (may be a different provider).
    let model = parentDeps.model;
    let provider = parentDeps.provider;
    let apiKey = parentDeps.apiKey;
    const wanted = sanitizeModelOverride(modelOverride, defs) || def.model || 'inherit';
    if (wanted === 'fast') {
      const fast = parentDeps.secrets
        ? await resolveFastModel(parentDeps.secrets, parentDeps.provider.id).catch(() => null)
        : null;
      if (fast) {
        provider = fast.fastProvider;
        apiKey = fast.fastApiKey;
        model = fast.fastModel;
      }
    } else if (wanted !== 'inherit') {
      if (modelKnownTo(provider, wanted, parentDeps.model)) model = wanted;
      else logger.warn(`[subagent] ${provider.id} has no model "${wanted}"; the child inherits ${parentDeps.model}`);
    }

    // Tools: the mode-permitted set (incl. MCP), minus anything this HOST
    // removed, minus the dispatch tools, optionally narrowed to the def's
    // allowlist. The capabilities are the base mode's — the synthetic mode
    // below only changes the label and the addon — so it is built first, and
    // the addon can then say what the host could not give.
    // A child one level short of the floor keeps `new_task` (when its mode
    // has it) and gets a dispatcher of its own; the floor gets neither.
    const mayNest = this.scope.depth + 1 < MAX_SUBAGENT_DEPTH;
    const tools = toolsForChild(
      toolsForMode(baseMode, parentDeps.mcp),
      parentDeps.tools,
      def.tools,
      mayNest
    );
    if (this.scope.depth > 0) {
      if (!isReadOnlyToolSet(tools)) {
        return {
          ok: false,
          reason: 'unavailable',
          message:
            `A subagent can only dispatch read-only work, and "${def.name}" can write or run commands. ` +
            'Do that part yourself, or dispatch explore for the survey.',
        };
      }
      if (this.scope.budget && this.scope.budget.left <= 0) {
        return {
          ok: false,
          reason: 'unavailable',
          message: `You have used all ${NESTED_DISPATCH_BUDGET} of your subagent dispatches. Do the rest yourself.`,
        };
      }
      if (this.scope.budget) this.scope.budget.left--;
    }
    const nests = mayNest && tools.some((t) => t.capability === 'subagent');

    // Synthetic mode: same tool capabilities as the base mode, but the agent's
    // own instructions are appended to the mode addon and the label shows the
    // agent name.
    const mode: ModeConfig = {
      ...baseMode,
      label: def.name,
      systemPromptAddon: [
        baseMode.systemPromptAddon,
        instructionsForChild(
          def,
          tools.map((t) => t.definition.name)
        ),
        nests ? nestedDispatchNote(NESTED_DISPATCH_BUDGET) : '',
      ]
        .map((s) => s.trim())
        .filter(Boolean)
        .join('\n\n'),
    };

    const session: SubagentSession = {
      id,
      parentToolId,
      agentType: def.name,
      prompt,
      mode: def.mode,
      model,
      status: 'pending',
      startedAt: Date.now(),
    };
    this.sessions.set(id, session);
    this.broadcast();

    // A hook the settings panel has always offered and nothing ever fired.
    // `HookEvent` declares twenty-one events, `HooksTab` puts all of them in
    // its dropdown, and nine had a producer — so a user who picked
    // SubagentStart wrote an automation that silently never ran. `name` is
    // what `HookManager.matches` probes, so it carries the agent type and a
    // matcher of `explore` works the way a tool matcher does.
    void parentDeps.hooks?.fire('SubagentStart', {
      name: def.name,
      id,
      prompt,
      mode: def.mode,
      model,
    });

    // The child's own dispatcher reads the CHILD's deps, which exist only
    // once childDeps has built them — hence the late-bound reference.
    const late: { deps?: AgentDeps } = {};
    const nested = nests
      ? new SubagentManager(
          () => {
            if (!late.deps) throw new Error('the dispatching subagent has not started yet');
            return late.deps;
          },
          this.mainWindow,
          { depth: this.scope.depth + 1, registry: this.scope.registry, budget: { left: NESTED_DISPATCH_BUDGET } }
        )
      : undefined;
    const deps = childDeps(parentDeps, { provider, apiKey, model, mode, tools, id, subagentManager: nested });
    late.deps = deps;
    const agent = new Agent(deps);
    seen.agent = agent;
    // Its own compactor, bound to ITSELF. A child is dispatched because the
    // work is large, which is exactly when a transcript needs pruning; the
    // parent's would rewrite the parent.
    try {
      const { Compactor } = await import('./compactor');
      agent.updateDeps({
        compactor: new Compactor({
          agent,
          summariser: async () => ({ provider, model, apiKey }),
          mainWindow: this.mainWindow,
          mode: () => mode,
          workspace: parentDeps.workspace,
          fileStateTracker: deps.fileStateTracker,
        }),
      });
    } catch {
      /* unreachable compactor — the child runs without one, as it always did */
    }
    session.agent = agent;
    session.status = 'running';
    this.broadcast();

    // Forward the child's event stream to the renderer (live transcript) and
    // capture its final attempt_completion result for the parent.
    let completionResult: string | undefined;
    let lastError: string | undefined;
    agent.on((e) => {
      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send(IPC.Subagents.Event, { subagentId: id, event: e });
      }
      // The result is the tool CALL's argument. The tool's own return value
      // is the stub's "(handled by agent core)", and that is what every
      // parent used to receive as its child's report.
      if (e.type === 'tool-execute-start' && e.name === 'attempt_completion') {
        const r = (e.input as { result?: unknown }).result;
        if (typeof r === 'string' && r.trim()) completionResult = r.trim();
      }
      // The Agent reports a failed request as an EVENT and resolves; without
      // this the child died on its first request in 0s and the parent was
      // told it "finished with no explicit result" (user screenshot 2026-09-02).
      if (e.type === 'error') lastError = e.message;
    });

    const timeoutController = new AbortController();
    const timer = setTimeout(() => {
      timeoutController.abort();
      agent.abort();
    }, this.timeoutMs);

    // The parent's Stop is the child's Stop. Same shape as the timeout above,
    // and distinguished from it so the parent is told which one happened.
    let stoppedWithParent = false;
    const onParentAbort = (): void => {
      stoppedWithParent = true;
      session.status = 'aborted';
      agent.abort();
    };
    parentSignal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      await agent.sendMessage(prompt);

      if (stoppedWithParent) {
        session.endedAt = Date.now();
        this.broadcast();
        // Whatever it managed to say still belongs to the parent — the same
        // salvage the timeout path does, for the same reason.
        const partial = completionResult ?? lastAssistantText(agent.getHistory());
        session.result = partial;
        return {
          ok: false,
          reason: 'aborted',
          message: partial
            ? `Subagent "${def.name}" was stopped with the turn that dispatched it. ` +
              `Partial result before the stop:\n\n${partial}`
            : `Subagent "${def.name}" was stopped with the turn that dispatched it.`,
        };
      }

      if (timeoutController.signal.aborted) {
        session.status = 'aborted';
        session.error = 'Timed out after 5 minutes.';
        session.endedAt = Date.now();
        // Salvage what the child produced before the cut-off — a research
        // subagent's near-complete answer is far more useful to the parent
        // than a bare timeout notice.
        const partial = completionResult ?? lastAssistantText(agent.getHistory());
        this.broadcast();
        if (partial) {
          session.result = partial;
          return {
            ok: false,
            reason: 'timeout',
            message:
              `Subagent "${def.name}" timed out after 5 minutes. ` +
              `Partial result before the cut-off:\n\n${partial}`,
          };
        }
        return {
          ok: false,
          reason: 'timeout',
          message: `Subagent "${def.name}" timed out after 5 minutes.`,
        };
      }
      if ((session.status as string) === 'aborted') {
        session.endedAt = Date.now();
        this.broadcast();
        return { ok: false, reason: 'aborted', message: `Subagent "${def.name}" was aborted.` };
      }

      const outcome = subagentOutcome({
        name: def.name,
        completionResult,
        lastText: lastAssistantText(agent.getHistory()),
        lastError,
      });
      session.status = outcome.status;
      session.result = outcome.result;
      session.error = outcome.error;
      session.endedAt = Date.now();
      this.broadcast();
      return { ok: outcome.status === 'completed', reason: outcome.status === 'completed' ? undefined : 'error', message: outcome.message };
    } catch (err) {
      session.status = 'error';
      session.error = err instanceof Error ? err.message : String(err);
      session.endedAt = Date.now();
      this.broadcast();
      return {
        ok: false,
        reason: 'error',
        message: `Subagent "${def.name}" error: ${session.error}`,
      };
    } finally {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
      // One place for three exits. The aborted path, the ordinary outcome and
      // the catch all settle `session` before they return, and a `finally`
      // runs after the return expression is evaluated — so this sees the
      // final status whichever way the dispatch ended.
      void parentDeps.hooks?.fire('SubagentEnd', {
        name: def.name,
        id,
        status: session.status,
        result: session.result ?? '',
        error: session.error ?? '',
      });
    }
  }

  list(): SubagentSession[] {
    return Array.from(this.sessions.values());
  }

  abort(id: string): void {
    const s = this.sessions.get(id);
    if (!s) return;
    if (s.status === 'running' || s.status === 'pending') {
      s.agent?.abort();
      s.status = 'aborted';
      s.endedAt = Date.now();
      this.broadcast();
    }
  }

  abortAll(): void {
    for (const s of this.sessions.values()) {
      if (s.status === 'running' || s.status === 'pending') {
        s.agent?.abort();
        s.status = 'aborted';
        s.endedAt = Date.now();
      }
    }
    this.broadcast();
  }

  toSummary(s: SubagentSession): SubagentSummary {
    return {
      id: s.id,
      parentToolId: s.parentToolId,
      agentType: s.agentType,
      prompt: s.prompt,
      mode: s.mode,
      model: s.model,
      status: s.status,
      result: s.result,
      error: s.error,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
    };
  }

  private broadcast(): void {
    this.scope.registry.broadcast((s) => this.toSummary(s));
  }
}
