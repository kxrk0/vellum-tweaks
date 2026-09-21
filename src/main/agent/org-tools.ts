/**
 * What an org policy forbids the model to hold.
 *
 * `OrgPolicyLoader` has answered `isToolDisabled(toolId)` and
 * `isMcpDisabled(serverName)` correctly since it was written, and nothing in
 * `src` ever asked. An org that set `disabledTools: ['execute_command']` got a
 * policy file that parsed, a loader that agreed the tool was disabled, and a
 * model that was handed it and ran it.
 *
 * Enforcement is two gates, and `agent.ts` states the reason in its own words
 * a few hundred lines below the tool list: "a model that names a tool anyway
 * still reached `deps.tools` and ran it". The list is what keeps a forbidden
 * tool out of the model's attention; the refusal at execute is what holds when
 * it names one from its own transcript — after a compaction, or because the
 * policy changed mid-session.
 *
 * A server is identified by its own name and never by splitting the tool's:
 * `mcpToolName` sanitizes, and past 64 characters it truncates and appends a
 * digest, so the string is not a reliable carrier. Both call sites have the
 * server already — `singleTurn` from the meta it is mapping, `executeTool`
 * from `resolveMcpTool` — which is the same conclusion `resolveMcpTool`
 * reached for itself.
 */

/** The slice of the policy this needs. `OrgPolicyLoader` satisfies it. */
export interface OrgToolPolicy {
  isToolDisabled(toolId: string): boolean;
  isMcpDisabled?(serverName: string): boolean;
}

/** The tools of this policy's allowed servers. Filtered by SERVER, not name. */
export function allowedMcpByPolicy<T extends { serverName: string }>(
  metas: T[],
  policy?: OrgToolPolicy
): T[] {
  if (!policy?.isMcpDisabled) return metas;
  return metas.filter((m) => !policy.isMcpDisabled!(m.serverName));
}

/** The tools this policy allows, by name. Covers static, skill and MCP alike. */
export function allowedByPolicy<T extends { definition: { name: string } }>(
  tools: T[],
  policy?: OrgToolPolicy
): T[] {
  if (!policy) return tools;
  return tools.filter((t) => !policy.isToolDisabled(t.definition.name));
}

/**
 * Why a call the model made anyway must be refused, or null to let it run.
 *
 * `serverName` is passed when the caller has resolved one; without it an MCP
 * name is judged only as a name, which is the honest answer rather than a
 * guess at where the separator falls.
 */
export function policyRefusal(
  name: string,
  policy?: OrgToolPolicy,
  serverName?: string | undefined
): string | null {
  if (!policy) return null;
  if (policy.isToolDisabled(name)) {
    return (
      `"${name}" is not available: your organization's policy disables this tool. ` +
      `Use another tool, or tell the user it is blocked by org policy.`
    );
  }
  if (serverName && policy.isMcpDisabled?.(serverName)) {
    return (
      `"${name}" is not available: your organization's policy disables the MCP ` +
      `server "${serverName}". Use another tool, or tell the user it is blocked ` +
      `by org policy.`
    );
  }
  return null;
}
