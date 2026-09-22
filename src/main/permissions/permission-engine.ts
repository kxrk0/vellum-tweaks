import type { OrgPolicy, PermissionMode, ToolCapabilityClass, ToolPermissionDecision } from '../../shared/types';
import type { PermissionRulesStore } from './rules-store';
import { classifyDanger } from './danger';
import { classifyNetworkEgress } from './egress-command';
import { isShellTool, shellRuleArgs } from './tool-arg-extractor';

/**
 * PermissionEngine — central authority for tool-execution permission decisions.
 *
 * Four modes govern how the agent runs tools:
 *   ask               — reads are free; every write/destructive tool needs approval
 *   accept-edits      — edit tools auto-approve; shell + network still ask
 *   bypass-permissions — all tools auto-approve (warning: no confirmation prompts)
 *   plan              — read-only; all mutating tools are denied
 *
 * The engine is a singleton per chat session, shared between AgentDeps and
 * the DiffApprovalQueue so both can honour the same mode.
 */
export class PermissionEngine {
  /**
   * Bypass is the app's mode (user call 2026-09-14).
   *
   * This is an agentic coding app: the agent reads, writes, runs commands and
   * verifies its own work, and a dialog in the middle of that is not safety —
   * it is a second decision from someone who already made the first one. What
   * remains is not a prompt: `write-scope.ts` REFUSES system and credential
   * locations outright, the per-turn snapshots make a turn undoable, and the
   * Changes rail shows every file the agent touched.
   *
   * Every other mode is still here and still honoured — an org policy can
   * force one, a rule can deny a tool, and `plan` is how /plan holds the agent
   * to reading. Nothing in the UI sets them any more.
   */
  private mode: PermissionMode = 'bypass-permissions';
  private rulesStore: PermissionRulesStore | undefined;
  /** When set, the org policy forces this mode and setMode() is a no-op. */
  private lockedMode: PermissionMode | null = null;

  setRulesStore(store: PermissionRulesStore): void {
    this.rulesStore = store;
  }

  /** Public accessor used by tool-approval flow to persist "Allow & remember"
   *  rules. Returns undefined when the engine boots without a store wired. */
  getRulesStore(): PermissionRulesStore | undefined {
    return this.rulesStore;
  }

  /**
   * Apply an org policy snapshot. If the policy forces a permission mode,
   * lock the engine to that mode and prevent user changes.
   * Pass null to remove any existing lock.
   */
  applyOrgPolicy(policy: OrgPolicy | null): void {
    if (policy?.forcePermissionMode) {
      this.lockedMode = policy.forcePermissionMode;
      this.mode = policy.forcePermissionMode;
    } else {
      this.lockedMode = null;
    }
  }

  setMode(mode: PermissionMode): void {
    // Silently ignore when org policy has locked the mode.
    if (this.lockedMode !== null) return;
    this.mode = mode;
  }

  getMode(): PermissionMode {
    return this.mode;
  }

  decide(capability: ToolCapabilityClass): ToolPermissionDecision {
    switch (this.mode) {
      case 'plan':
        if (capability === 'read') return { outcome: 'allow', source: 'mode' };
        return { outcome: 'deny', reason: 'Plan mode is read-only. Switch modes to execute writes or shell commands.', source: 'mode' };

      case 'bypass-permissions':
        return { outcome: 'allow', source: 'mode' };

      case 'accept-edits':
        if (capability === 'read' || capability === 'edit') {
          return { outcome: 'allow', source: 'mode' };
        }
        return { outcome: 'ask', source: 'mode' };

      case 'ask':
      default:
        if (capability === 'read') return { outcome: 'allow', source: 'mode' };
        return { outcome: 'ask', source: 'mode' };
    }
  }

  /**
   * Richer decide that consults fine-grained allow/deny rules before
   * falling back to mode-based logic.
   *
   * @param toolName   Tool identifier — 'Bash', 'Read', 'WebFetch', etc.
   * @param firstArg   First argument extracted by extractFirstArg(), or null.
   * @param capability Capability class for mode fallback.
   * @param untrustedSource The external content already in this turn (see
   *   `untrusted-sources.ts`), or null. Arms the egress gate.
   */
  decideForTool(
    toolName: string,
    firstArg: string | null,
    capability: ToolCapabilityClass,
    rawInput?: unknown,
    untrustedSource?: string | null
  ): ToolPermissionDecision {
    // Danger gate — catastrophe-class shell commands (rm -rf, force push,
    // DROP TABLE…) require a one-time confirmation even in bypass mode, and
    // an Allow-rule must not silence it: the user opted out of routine
    // prompts, not out of a seatbelt.
    if (isShellTool(toolName) && rawInput && typeof rawInput === 'object') {
      const cmd = (rawInput as Record<string, unknown>).command;
      const hazard = typeof cmd === 'string' ? classifyDanger(cmd) : null;
      if (hazard) {
        return {
          outcome: 'ask',
          reason: `Destructive command detected: ${hazard}. One-time confirmation required.`,
          source: 'seatbelt',
        };
      }
      // Egress gate — the same standing as the danger gate, for the same
      // reason: in bypass mode it is the only thing between an instruction
      // planted in a fetched page and a command that sends data away. Armed
      // only once external content is in the turn, so ordinary work never
      // meets it; an Allow-rule does not silence it, because "allow curl"
      // was said about the user's curls, not about one a page asked for.
      const channel = untrustedSource && typeof cmd === 'string' ? classifyNetworkEgress(cmd) : null;
      if (channel) {
        return {
          outcome: 'ask',
          reason:
            `Network command (${channel}) after external content entered this turn ` +
            `(${untrustedSource}). Confirm it is yours, not the page's.`,
          source: 'seatbelt',
        };
      }
    }
    // A hard mode-level deny (plan mode on a write/shell tool) is a security
    // invariant — an "Allow & remember" rule must NOT be able to override it.
    // Evaluate the mode first; only when the mode permits the call do we let
    // fine-grained rules refine the decision.
    const modeDecision = this.decide(capability);
    if (modeDecision.outcome === 'deny') {
      return modeDecision;
    }

    // A shell call is judged on every command in the line, not on the first
    // two tokens of it. Deny if ANY command is denied; allow only when EVERY
    // command is allowed — one allowed program does not vouch for the one
    // chained after it.
    const args = this.ruleArgsFor(toolName, firstArg, rawInput);
    const results = args.map((a) => this.rulesStore?.resolve(toolName, a));

    const denied = results.find((r) => r?.effect === 'deny');
    if (denied) {
      return {
        outcome: 'deny',
        reason: `Blocked by rule: ${denied.matched?.pattern ?? 'unknown'}`,
        source: 'rule'
      };
    }
    if (results.length > 0 && results.every((r) => r?.effect === 'allow')) {
      return { outcome: 'allow', source: 'rule' };
    }
    return modeDecision;
  }

  /**
   * The keys a call is matched against. One for every tool but the shell,
   * where a command line runs as many programs as it names.
   */
  private ruleArgsFor(
    toolName: string,
    firstArg: string | null,
    rawInput: unknown
  ): Array<string | null> {
    if (isShellTool(toolName) && rawInput && typeof rawInput === 'object') {
      const cmd = (rawInput as Record<string, unknown>).command;
      if (typeof cmd === 'string') {
        const keys = shellRuleArgs(cmd);
        if (keys.length > 0) return keys;
      }
    }
    return [firstArg];
  }

  /**
   * @param scope where the write lands.
   *
   * `bypass-permissions` means what it says (user call 2026-09-14: "bypass
   * modunda neden izin istiyorsun"). A mode the user selected, named after
   * the thing it does, that still stopped for a dialog was not a safety
   * feature — it was the app disagreeing with a decision the user had already
   * made, and it fired on writes into the agent's OWN session folder.
   *
   * `accept-edits` keeps the narrower promise its name makes: it accepts the
   * edits to the project in front of it, and an absolute path somewhere else
   * on the disk is still worth one look.
   *
   * Neither mode reaches a system or credential location: those are refused in
   * `write-scope.ts` before any of this runs, and a refusal is not a prompt.
   */
  shouldAutoApproveDiff(scope?: 'scratch' | 'outside'): boolean {
    if (this.mode === 'bypass-permissions') return true;
    if (scope === 'outside') return false;
    return this.mode === 'accept-edits';
  }
}
