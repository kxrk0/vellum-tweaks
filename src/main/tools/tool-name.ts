/**
 * The shape every provider demands of a tool name: `^[a-zA-Z0-9_-]{1,64}$`.
 * Anthropic, OpenAI-compatible APIs and Google all enforce it, and they
 * enforce it over the WHOLE tools array — one illegal name fails the request,
 * so a single MCP server with a dot in its name took down every turn (DeepSeek
 * 400, `Invalid 'tools[17].function.name'`, user screenshot 2026-09-14).
 *
 * Names reaching here come from places we do not control: MCP servers, plugin
 * manifests, skill frontmatter.
 */
export const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
export const MAX_TOOL_NAME_LENGTH = 64;

export function isLegalToolName(name: string): boolean {
  return TOOL_NAME_PATTERN.test(name);
}

/** A stable 4-character tail for a name that had to be cut, so two long names
 *  that share a prefix do not collapse into one. */
function digest(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  // The LAST characters, not the first: two names differing only in their tail
  // produce hashes differing only in their low digits, and a leading slice
  // handed both the same tail — which is the collision this exists to avoid.
  return Math.abs(hash).toString(36).padStart(4, '0').slice(-4);
}

/**
 * Coerce a name into the legal shape. Illegal characters become underscores
 * and an overlong name keeps its head with a digest as its tail. An empty
 * result falls back rather than producing a nameless tool.
 */
export function sanitizeToolName(name: string, fallback = 'tool'): string {
  const cleaned = name.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!cleaned) return fallback;
  if (cleaned.length <= MAX_TOOL_NAME_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_TOOL_NAME_LENGTH - 5)}_${digest(cleaned)}`;
}
