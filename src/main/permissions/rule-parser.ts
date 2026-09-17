import type { PermissionRule } from '../../shared/types';
import { canonicalToolName } from '../agent/tool-aliases';

export interface ParsedRule {
  toolName: string;          // 'Bash', 'Read', 'Edit', 'Write', 'WebFetch', 'MCP', or '*'
  argMatcher: string | null; // glob/regex string after parens; null = any arg
}

export function parsePattern(pattern: string): ParsedRule | null {
  const match = pattern.match(/^([A-Za-z_*][A-Za-z0-9_]*)(?:\(([^)]*)\))?$/);
  if (!match) return null;
  const [, toolName, argMatcher] = match;
  return { toolName: toolName ?? '*', argMatcher: argMatcher ?? null };
}

/** Convert a glob pattern like 'git:*' or './src/**' or 'api.openai.com/*' into a RegExp.
 *
 * `looseStar` makes a single `*` match across `/` too. Path-shaped args
 * (Read/Edit/WebFetch) want the segment-scoped `*`; shell COMMANDS don't —
 * a rule like `Bash(node:*)` must match `node scripts/build.mjs`, whose key is
 * `node:scripts/build.mjs`, and requiring users to remember `**` for commands
 * is a foot-gun.
 *
 * The example is written with a colon on purpose: a shell key is `first:second`
 * (see tool-arg-extractor), so the space form `Bash(node *)` matches nothing at
 * all. This comment used to be written that way and read as an endorsement. */
export function patternToRegex(pattern: string, opts?: { looseStar?: boolean }): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__GLOBSTAR__')
    .replace(/\*/g, opts?.looseStar ? '.*' : '[^/]*')
    .replace(/__GLOBSTAR__/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`);
}

export function ruleMatches(
  rule: PermissionRule,
  toolName: string,
  arg: string | null
): boolean {
  const parsed = parsePattern(rule.pattern);
  if (!parsed) return false;
  // Canonicalise both sides so a rule written as `Bash(...)` matches a call
  // the model emitted as `execute_command` (and vice-versa).
  if (
    parsed.toolName !== '*' &&
    canonicalToolName(parsed.toolName) !== canonicalToolName(toolName)
  ) {
    return false;
  }
  if (!parsed.argMatcher) return true; // tool-only rule matches any arg
  if (arg == null) return false;
  // Shell command args are free text, not paths — `*` spans everything.
  const looseStar = canonicalToolName(parsed.toolName) === canonicalToolName('Bash');
  return patternToRegex(parsed.argMatcher, { looseStar }).test(arg);
}
