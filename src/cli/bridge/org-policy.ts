import { loadMain } from './main-modules';

/**
 * The enterprise org policy, on the hosts that ignored it.
 *
 * `AgentDeps.orgPolicy` gates three things in `agent.ts` — the tool LIST the
 * model is shown (`allowedByPolicy`), the EXECUTE path behind it
 * (`policyRefusal`, for a name carried from the transcript) and which MCP
 * SERVERS survive (`allowedMcpByPolicy`) — and it was set by `ipc/chat.ts` and
 * by nothing in `src/cli`. Absent, it does not mean "no restrictions
 * configured"; it removes them, the same optional-dep asymmetry already met
 * for `fileStateTracker`, `skillLoader`, `privacy`, `sessions`, `secrets` and
 * `hooks`.
 *
 * The file is deliberately a SYSTEM path — `%PROGRAMDATA%\\Vellum`,
 * `/Library/Application Support/Vellum`, `/etc/vellum` — because, in the
 * loader's own words, "dropping a JSON file in userData defeats forced
 * redaction". An administrator setting it expects it to bind the machine, and
 * a CLI on that machine was the hole; `vellum serve` runs this same bridge and
 * is reachable over the network.
 *
 * The MODEL half rides along. A policy that forbids a provider is not enforced
 * by filtering tools: this host picks provider and model at startup, so the
 * refusal has to land before the turn — which is what `ipc/chat.ts` does at
 * each of its own four picking sites.
 */

/** Everything `main/org` asks of a policy. `OrgPolicyLoader` satisfies all of
 *  it; the slices are declared separately over there so each caller depends
 *  only on what it uses. */
export interface CliOrgPolicy {
  isToolDisabled(toolId: string): boolean;
  isMcpDisabled?(serverName: string): boolean;
  isProviderAllowed(provider: string): boolean;
  isModelAllowed(model: string): boolean;
  get(): {
    policy: {
      allowedProviders?: string[] | undefined;
      allowedModels?: string[] | undefined;
      contact?: string | undefined;
    } | null;
  };
}

export interface OrgGate {
  /** Hand this to `AgentDeps.orgPolicy`. Null when this machine has none. */
  policy: CliOrgPolicy | null;
  /** Why this pair may not be used, or null to let it through. */
  refuseModel(provider: string, model: string): string | null;
}

/** A machine with no policy: the ordinary case, and it must read as "nothing
 *  configured" rather than "everything forbidden". */
const OPEN: OrgGate = { policy: null, refuseModel: () => null };

/** What `org/model-gate.ts` exports, as this host calls it. */
export type ModelRefusal = (
  provider: string,
  model: string,
  policy?: CliOrgPolicy
) => string | null;

/**
 * The gate, given a policy and main's rule. Pure, so it can be asked.
 *
 * The model rule is NOT re-implemented here. `org/model-gate.ts` decides the
 * wording and the provider-before-model ordering — switching the model cannot
 * fix a forbidden provider — and a second copy on this host would be a second
 * answer to one question, which is how two remedies to one observation end up
 * contradicting each other.
 */
export function buildOrgGate(policy: CliOrgPolicy | null, refusal: ModelRefusal): OrgGate {
  if (!policy) return OPEN;
  return {
    policy,
    refuseModel: (provider, model) => {
      try {
        return refusal(provider, model, policy);
      } catch {
        // A policy file that parses but whose accessors throw cannot vouch for
        // this pair. Silence here would GRANT, so it refuses — naming the
        // provider, which is the broader of the two.
        return `Your organization's policy could not be read, so the provider "${provider}" is not allowed.`;
      }
    },
  };
}

/**
 * Load the machine's policy, or answer OPEN when there is none.
 *
 * A loader that cannot be built at all is the same answer for the same
 * reason: a CLI that refused to run because an optional enterprise feature
 * failed to import would be a worse failure than the one this fixes.
 *
 * `load` is injected so that reason can be tested without breaking an import
 * — the same seam `archiveSources` takes its `exists` through.
 */
export async function loadOrgGate(load: typeof loadMain = loadMain): Promise<OrgGate> {
  try {
    const [loaderMod, gateMod] = await Promise.all([
      load('org/policy-loader.ts'),
      load('org/model-gate.ts'),
    ]);
    const policy = new loaderMod.OrgPolicyLoader() as CliOrgPolicy & { load(): Promise<void> };
    await policy.load();
    return buildOrgGate(policy, gateMod.modelRefusal as ModelRefusal);
  } catch {
    return OPEN;
  }
}
