import type { OrgPolicy, PermissionMode, ToolCapabilityClass, ToolPermissionDecision } from '../../shared/types';
import type { PermissionRulesStore } from './rules-store';
import { classifyDanger } from './danger';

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
  private mode: PermissionMode = 'ask';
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
   */
  decideForTool(
    toolName: string,
    firstArg: string | null,
    capability: ToolCapabilityClass,
    rawInput?: unknown
  ): ToolPermissionDecision {
    // Danger gate — catastrophe-class shell commands (rm -rf, force push,
    // DROP TABLE…) require a one-time confirmation even in bypass mode, and
    // an Allow-rule must not silence it: the user opted out of routine
    // prompts, not out of a seatbelt.
    if (
      (toolName === 'execute_command' || toolName === 'Bash' || toolName === 'PowerShell') &&
      rawInput && typeof rawInput === 'object'
    ) {
      const cmd = (rawInput as Record<string, unknown>).command;
      const hazard = typeof cmd === 'string' ? classifyDanger(cmd) : null;
      if (hazard) {
        return {
          outcome: 'ask',
          reason: `Destructive command detected: ${hazard}. One-time confirmation required.`,
          source: 'rule',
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

    const ruleResult = this.rulesStore?.resolve(toolName, firstArg);
    if (ruleResult?.effect === 'deny') {
      return {
        outcome: 'deny',
        reason: `Blocked by rule: ${ruleResult.matched?.pattern ?? 'unknown'}`,
        source: 'rule'
      };
    }
    if (ruleResult?.effect === 'allow') {
      return { outcome: 'allow', source: 'rule' };
    }
    return modeDecision;
  }

  /**
   * @param scope where the write lands. A write OUTSIDE the bound workspace is
   *   never auto-approved — not in accept-edits, not in bypass-permissions.
   *   The whole reason out-of-root writes are allowed at all is that the user
   *   sees and confirms each one; a mode that skipped that would turn a coding
   *   agent into an unrestricted filesystem writer. Scratch writes land in the
   *   app's own directory and follow the normal mode rules.
   */
  shouldAutoApproveDiff(scope?: 'scratch' | 'outside'): boolean {
    if (scope === 'outside') return false;
    return this.mode === 'accept-edits' || this.mode === 'bypass-permissions';
  }
}
