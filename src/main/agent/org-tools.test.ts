import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { allowedByPolicy, allowedMcpByPolicy, policyRefusal } from './org-tools';

/**
 * Two org-policy fields with a predicate and no caller.
 *
 * `OrgPolicyLoader.isToolDisabled` and `.isMcpDisabled` were written, were
 * right, and were called from nowhere in `src`. An org that wrote
 * `disabledTools: ['execute_command']` got a policy file that parsed, a loader
 * that agreed the tool was disabled, and a model that was handed it and ran it.
 */

const tool = (name: string): { definition: { name: string } } => ({ definition: { name } });

describe('allowedByPolicy', () => {
  it('passes everything through with no policy', () => {
    const tools = [tool('read_file'), tool('execute_command')];
    expect(allowedByPolicy(tools, undefined).map((t) => t.definition.name)).toEqual([
      'read_file',
      'execute_command',
    ]);
  });

  it('drops a tool the policy names', () => {
    const policy = { isToolDisabled: (n: string) => n === 'execute_command' };
    const kept = allowedByPolicy([tool('read_file'), tool('execute_command')], policy);
    expect(kept.map((t) => t.definition.name)).toEqual(['read_file']);
  });

  it('drops an MCP tool the policy names outright', () => {
    // A policy may name one MCP tool without disabling its whole server, and
    // those names reach this filter like any other.
    const policy = { isToolDisabled: (n: string) => n === 'mcp__github__create_issue' };
    const kept = allowedByPolicy(
      [tool('mcp__github__create_issue'), tool('mcp__github__get_issue')],
      policy
    );
    expect(kept.map((t) => t.definition.name)).toEqual(['mcp__github__get_issue']);
  });
});

describe('allowedMcpByPolicy', () => {
  const metas = [
    { serverName: 'github', toolName: 'create_issue' },
    { serverName: 'github', toolName: 'get_issue' },
    { serverName: 'probe', toolName: 'ping' },
  ];

  it('drops every tool of a disabled server and keeps the rest', () => {
    const kept = allowedMcpByPolicy(metas, {
      isToolDisabled: () => false,
      isMcpDisabled: (s) => s === 'github',
    });
    expect(kept.map((m) => `${m.serverName}.${m.toolName}`)).toEqual(['probe.ping']);
  });

  it('passes everything through with no policy', () => {
    expect(allowedMcpByPolicy(metas, undefined)).toHaveLength(3);
  });

  it('passes everything through for a policy that cannot answer about MCP', () => {
    // The slice the agent is handed makes `isMcpDisabled` optional, so a
    // narrower object must not throw.
    expect(allowedMcpByPolicy(metas, { isToolDisabled: () => true })).toHaveLength(3);
  });

  it('reads the server off the meta, never out of the tool name', () => {
    // `mcpToolName` sanitizes and, past 64 characters, truncates and appends a
    // digest — so the wire name is not a reliable carrier for the server. A
    // server whose own name holds the separator is the case that proves it.
    const odd = [{ serverName: 'acme__internal', toolName: 'deploy' }];
    const kept = allowedMcpByPolicy(odd, {
      isToolDisabled: () => false,
      isMcpDisabled: (s) => s === 'acme__internal',
    });
    expect(kept).toHaveLength(0);
  });
});

describe('policyRefusal', () => {
  it('answers null for a tool the policy allows', () => {
    expect(policyRefusal('read_file', { isToolDisabled: () => false })).toBeNull();
  });

  it('answers null with no policy at all', () => {
    expect(policyRefusal('read_file', undefined)).toBeNull();
  });

  it('names the tool and says it was the org policy', () => {
    const reason = policyRefusal('execute_command', {
      isToolDisabled: (n) => n === 'execute_command',
    });
    expect(reason).toBeTruthy();
    expect(reason!).toContain('execute_command');
    expect(reason!).toMatch(/org(anization)?['’]?s? polic/i);
  });

  it('refuses a call to a disabled MCP server, naming the server', () => {
    const reason = policyRefusal(
      'mcp__github__create_issue',
      { isToolDisabled: () => false, isMcpDisabled: (s) => s === 'github' },
      'github'
    );
    expect(reason).toBeTruthy();
    expect(reason!).toContain('github');
  });

  it('lets an MCP call through when its server is allowed', () => {
    expect(
      policyRefusal(
        'mcp__probe__ping',
        { isToolDisabled: () => false, isMcpDisabled: (s) => s === 'github' },
        'probe'
      )
    ).toBeNull();
  });

  it('judges an unresolved MCP name as a name only', () => {
    // With no server resolved there is nothing honest to say about the
    // server; guessing where the separator falls is what this avoids.
    expect(
      policyRefusal('mcp__github__create_issue', {
        isToolDisabled: () => false,
        isMcpDisabled: () => true,
      })
    ).toBeNull();
  });
});

/**
 * The policy, at the five places it can be lost.
 *
 * Every case above passes on a build where nothing calls any of this — which
 * is exactly the state those two predicates shipped in. Comments are stripped
 * first, because the paragraph above each call names the symbol a gate is
 * looking for.
 */
const read = (...parts: string[]): string =>
  stripComments(readFileSync(join(process.cwd(), ...parts), 'utf-8'));

/** The object literal a constructor is handed — inline or by identifier. */
function literalFor(src: string, ctorName: string): string {
  const closed = (open: number): string => {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
    }
    return '';
  };
  const call = new RegExp('new\\s+' + ctorName + '\\(\\s*([A-Za-z_$][\\w$]*|\\{)').exec(src);
  if (!call) return '';
  if (call[1] === '{') return closed(src.indexOf('{', call.index));
  const decl = new RegExp('\\bconst\\s+' + call[1] + '[^=\\n]*=\\s*\\{').exec(src);
  return decl ? closed(src.indexOf('{', decl.index)) : '';
}

describe('the policy reaches the agent', () => {
  const agent = read('src', 'main', 'agent', 'agent.ts');

  it('filters the tool list the model is shown', () => {
    expect(agent, 'agent.ts never calls allowedByPolicy').toContain('allowedByPolicy(');
  });

  it('filters MCP servers before their tools are built', () => {
    expect(agent, 'agent.ts never calls allowedMcpByPolicy').toContain('allowedMcpByPolicy(');
  });

  it('refuses at execute as well', () => {
    // The list is what the model is SHOWN. A name it carries from its own
    // transcript reaches `deps.tools` without passing the list again.
    expect(agent, 'agent.ts never calls policyRefusal').toContain('policyRefusal(');
  });

  it('reports that refusal as a refusal', () => {
    // `errorKind` rides on the event the renderer and `vellum task --json`
    // read, and `toolFaultRate` counts everything that is not `refusal` or
    // `exit`. A policy working as written must not read as a broken tool.
    expect(agent.replace(/\s+/g, ' ')).toMatch(
      /refuseCall\(\s*tu,\s*resolvedName,\s*policyBlock,\s*'refusal'\s*\)/
    );
  });

  it('is in the deps literal the Agent is actually handed', () => {
    // The parameter alone is not the wiring: `orgPolicy` appears in the
    // signature whether or not the literal below carries it.
    const deps = literalFor(read('src', 'main', 'ipc', 'chat.ts'), 'Agent');
    expect(deps, 'no Agent deps literal found in ipc/chat.ts').not.toBe('');
    expect(deps, 'ipc/chat.ts builds an Agent without orgPolicy').toMatch(/\borgPolicy\b/);
  });

  it('main hands ipc/chat.ts the loader', () => {
    const index = read('src', 'main', 'index.ts');
    const call = /registerChatHandlers\(([^;]*?)\);/s.exec(index);
    expect(call, 'no registerChatHandlers call found').not.toBeNull();
    expect(call![1], 'registerChatHandlers is called without the org policy loader').toContain(
      'orgPolicyLoader'
    );
  });
});
