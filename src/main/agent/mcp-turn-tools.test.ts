import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { mcpCapabilityFor, mcpFlagsFor, modeAllowsMcp, mcpModeRefusal } from './mcp-turn-tools';
import { MODES } from './modes';

/**
 * Ask mode held every MCP tool, including the ones that write.
 *
 * `ask` declares `allowed: ['read', 'mcp-read']` and omits `mcp-all` on
 * purpose — that split is the only reason the two buckets exist, and
 * `modeAllowsCapability` is what enforces it. It never ran on an MCP tool.
 * Every host builds `AgentDeps.tools` with `toolsForMode(mode)` and no
 * manager, so the static tools are filtered and the MCP tools are not:
 * `singleTurn` merges `this.deps.mcp.listTools()` straight into the turn's
 * list, and the `capability` it computes there is read by nothing. A mode
 * whose tagline is "Single-turn read-only Q&A", and whose prompt addon says
 * "never modify anything", was handed a server's `delete_repository`.
 *
 * The classification was wrong on the same line. `agent.ts` had
 * `meta.readOnlyHint ? 'mcp-read' : 'mcp-all'`, which reads an ABSENT
 * annotation as "writes" — and most servers send none. `mcp-bridge.ts`
 * records what that costs in its own words: "every MCP tool was tagged
 * `mcp-all`, so read-only modes got NO MCP tools at all, even pure-read
 * ones". So the two halves cancelled: the filter that would have emptied ask
 * mode was missing, which is the only reason the wrong default never showed.
 * Fixing one without the other turns a hole into a dead bucket.
 */

const t = (toolName: string, hints: Partial<Record<string, boolean>> = {}) => ({
  toolName,
  ...hints,
});

describe('mcpCapabilityFor', () => {
  it('takes the server at its word when it says read-only', () => {
    expect(mcpCapabilityFor(t('delete_everything', { readOnlyHint: true }))).toBe('mcp-read');
  });

  it('takes the server at its word when it says it writes', () => {
    // A name guess must never overrule a declaration — `get_and_delete` is
    // exactly the shape that would.
    expect(mcpCapabilityFor(t('get_issue', { readOnlyHint: false }))).toBe('mcp-all');
  });

  it('falls back to the leading verb when the server says nothing', () => {
    // The ordinary case: annotations are optional and most servers omit them.
    expect(mcpCapabilityFor(t('list_repos'))).toBe('mcp-read');
    expect(mcpCapabilityFor(t('getIssue'))).toBe('mcp-read');
    expect(mcpCapabilityFor(t('create_issue'))).toBe('mcp-all');
    expect(mcpCapabilityFor(t('deleteAfterRead'))).toBe('mcp-all');
  });
});

describe('mcpFlagsFor', () => {
  it('keeps the conservative defaults when the server declares nothing', () => {
    // A leading verb decides whether to OFFER a tool, where the alternative
    // is offering nothing. It cannot claim a call is parallel-safe or
    // retryable; there the conservative answer is already right.
    expect(mcpFlagsFor(t('list_repos'))).toEqual({
      destructive: false,
      parallelSafe: false,
      idempotent: false,
    });
  });

  it('reads them when it does', () => {
    expect(mcpFlagsFor(t('get_issue', { readOnlyHint: true }))).toEqual({
      destructive: false,
      parallelSafe: true,
      idempotent: true,
    });
    expect(mcpFlagsFor(t('drop_table', { destructiveHint: true }))).toEqual({
      destructive: true,
      parallelSafe: false,
      idempotent: false,
    });
  });

  it('never marks a declared read-only tool destructive', () => {
    expect(
      mcpFlagsFor(t('x', { readOnlyHint: true, destructiveHint: true })).destructive
    ).toBe(false);
  });
});

describe('modeAllowsMcp', () => {
  it('lets a read-class tool into ask mode', () => {
    expect(modeAllowsMcp(MODES.ask, t('search_code'))).toBe(true);
    expect(modeAllowsMcp(MODES.ask, t('anything', { readOnlyHint: true }))).toBe(true);
  });

  it('keeps a write-class tool OUT of ask mode', () => {
    expect(modeAllowsMcp(MODES.ask, t('create_issue'))).toBe(false);
    expect(modeAllowsMcp(MODES.ask, t('get_issue', { readOnlyHint: false }))).toBe(false);
  });

  it('lets both into agent mode, which declares mcp-all', () => {
    expect(modeAllowsMcp(MODES.agent, t('create_issue'))).toBe(true);
    expect(modeAllowsMcp(MODES.agent, t('list_repos'))).toBe(true);
  });

  it('does not empty ask mode of MCP tools, which is the other failure', () => {
    // An annotation-less read tool must still arrive. Filtering with the old
    // `readOnlyHint ? read : all` would have dropped it.
    const readish = ['list_repos', 'get_issue', 'search_docs', 'fetch_page', 'describe_table'];
    for (const name of readish) {
      expect(modeAllowsMcp(MODES.ask, t(name)), name).toBe(true);
    }
  });
});

describe('mcpModeRefusal', () => {
  it('is null for a call the mode permits', () => {
    expect(mcpModeRefusal(MODES.ask, t('list_repos'))).toBeNull();
    expect(mcpModeRefusal(MODES.agent, t('create_issue'))).toBeNull();
  });

  it('names the tool, the mode and the way forward', () => {
    // A refusal with no way out costs a whole turn — the rule the tool
    // failure paths already follow.
    const why = mcpModeRefusal(MODES.ask, t('create_issue'));
    expect(why).toContain('create_issue');
    expect(why).toContain(MODES.ask.label);
    expect(why).toMatch(/Agent mode/);
  });
});

/**
 * Two gates, the shape the org policy already uses: narrow the list, and
 * refuse at execute. The second is what holds when the name comes from the
 * model's own transcript after a mode change.
 */
describe('agent.ts uses it at both seams', () => {
  const agent = stripComments(
    readFileSync(join(process.cwd(), 'src', 'main', 'agent', 'agent.ts'), 'utf-8')
  ).split('\r\n').join('\n');

  it('the per-turn merge classifies through it', () => {
    expect(agent, 'the turn list still classifies MCP inline').not.toMatch(
      /capability: \(meta\.readOnlyHint \? 'mcp-read' : 'mcp-all'\)/
    );
    expect(agent, 'the turn list does not use the shared classifier').toContain(
      'mcpCapabilityFor('
    );
  });

  it('the per-turn merge filters by mode', () => {
    expect(agent, 'MCP tools still bypass the mode filter').toMatch(
      /modeAllowsMcp\(this\.deps\.mode/
    );
  });

  it('and execute refuses a call the mode does not allow', () => {
    expect(agent, 'nothing refuses a write-class MCP call in a read-only mode').toContain(
      'mcpModeRefusal('
    );
    // As a refusal, not a fault: the harness is declining a call it could
    // otherwise have attempted, which is this repo's own wording, and a fault
    // would feed `toolFaultRate` a rate computed from the gate working.
    const at = agent.indexOf('mcpModeRefusal(');
    expect(agent.slice(at, at + 400), 'the refusal is charged to the tool as a fault').toContain(
      "'refusal'"
    );
  });
});
