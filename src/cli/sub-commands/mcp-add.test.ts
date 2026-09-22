import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { planMcpAdd, MCP_ADD_USAGE } from './mcp-add';

/**
 * `vellum mcp add` could not work in either form it documents.
 *
 * Driven live 2026-09-22, exactly what its own usage line prints:
 *
 *   vellum mcp add probe --command "node"        -> unknown option `--command`
 *   vellum mcp add remote --url "https://…/mcp"  -> unknown option `--url`
 *   .vellum/mcp.json                             -> []
 *
 * The handler scanned `opts.args` for `--command`, but cac parses a `--flag`
 * as an OPTION, finds it unregistered on the `mcp` command, and throws in
 * `checkUnknownOptions` before any action runs. There was no way to add an
 * MCP server from the CLI at all.
 *
 * It was invisible until the tick before this one: the throw reached the
 * shim's catch-all, which printed a `CACError` and five frames of
 * `node_modules`, so it read as a crash inside cac rather than as a
 * contradiction between our own usage string and our own parser.
 *
 * The second bug in the same block only mattered once the first was fixed:
 *
 *   server.args = opts.args.slice(cmdIdx + 2).filter((a) => !a.startsWith('--'))
 *
 * — the server's OWN argv, silently stripped of every flag. `npx -y pkg
 * --port 3000` would have been stored as `-y pkg 3000`, and the server would
 * have been launched with a bare number where a port flag belonged. cac's
 * `--` separator carries them through verbatim instead.
 */

describe('planMcpAdd', () => {
  it('refuses with usage when no name is given', () => {
    const out = planMcpAdd('', {});
    expect(out.kind).toBe('error');
    expect(out.kind === 'error' && out.message).toContain(MCP_ADD_USAGE);
  });

  it('refuses a nameless server even when a transport IS named', () => {
    // The bare `planMcpAdd('', {})` case cannot see this guard: with no
    // transport either it falls through to the same usage message at the
    // bottom. A sweep proved it — deleting the name check survived.
    const out = planMcpAdd('   ', { command: 'node' });
    expect(out.kind).toBe('error');
  });

  it('refuses with usage when neither transport is named', () => {
    const out = planMcpAdd('probe', {});
    expect(out.kind).toBe('error');
    expect(out.kind === 'error' && out.message).toContain(MCP_ADD_USAGE);
  });

  it('builds a stdio server from --command', () => {
    const out = planMcpAdd('probe', { command: 'node' });
    expect(out).toEqual({
      kind: 'server',
      server: { name: 'probe', enabled: true, command: 'node', args: [] },
    });
  });

  it('keeps the server’s own argv exactly, flags and all', () => {
    // The old code filtered out anything starting with `--`, so a real
    // invocation lost the flag and kept its value.
    const out = planMcpAdd('gh', {
      command: 'npx',
      rest: ['-y', '@modelcontextprotocol/server-github', '--port', '3000'],
    });
    expect(out.kind === 'server' && out.server.args).toEqual([
      '-y',
      '@modelcontextprotocol/server-github',
      '--port',
      '3000',
    ]);
  });

  it('builds an http server from --url', () => {
    const out = planMcpAdd('remote', { url: 'https://example.com/mcp' });
    expect(out).toEqual({
      kind: 'server',
      server: { name: 'remote', enabled: true, url: 'https://example.com/mcp' },
    });
  });

  it('prefers --command when both are given, and says so', () => {
    // Two transports is a mistake worth naming rather than resolving in
    // silence: one of them is being ignored.
    const out = planMcpAdd('both', { command: 'node', url: 'https://x/mcp' });
    expect(out.kind).toBe('error');
    expect(out.kind === 'error' && out.message).toMatch(/--command.*--url|--url.*--command/);
  });

  it('refuses a `--` block with no command to attach it to', () => {
    const out = planMcpAdd('x', { url: 'https://x/mcp', rest: ['-y'] });
    expect(out.kind).toBe('error');
  });

  it('trims the name, since a shell quote leaves spaces behind', () => {
    const out = planMcpAdd('  probe  ', { command: 'node' });
    expect(out.kind === 'server' && out.server.name).toBe('probe');
  });
});

describe('the router registers the flags the usage line promises', () => {
  const src = stripComments(
    fs.readFileSync(path.resolve(__dirname, '..', 'index.ts'), 'utf8')
  );
  const at = src.indexOf("'mcp <action> [...args]'");
  const block = src.slice(at, at + 900);

  it('declares --command on the mcp command', () => {
    expect(at, 'the mcp registration moved — re-anchor this gate').toBeGreaterThan(0);
    // Unregistered is the whole bug: cac rejects a flag it was never told
    // about, before the action that reads it ever runs.
    expect(block).toMatch(/\.option\(\s*'--command/);
  });

  it('declares --url on the mcp command', () => {
    expect(block).toMatch(/\.option\(\s*'--url/);
  });
});

describe('the command hands the planner what the user typed', () => {
  /**
   * `runMcp` calls `process.exit` on every branch, so it cannot be asked a
   * question directly — which is why the decision was lifted out in the first
   * place. This is the other half: that the lifted function is CALLED, and
   * called with the name rather than something constant. A sweep replacing the
   * argument with a literal survived everything above.
   */
  const src = stripComments(fs.readFileSync(path.join(__dirname, 'mcp.ts'), 'utf8'));

  it('passes the positional name, the flags and the `--` block', () => {
    expect(src).toMatch(/planMcpAdd\(\s*opts\.args\[0\]/);
    expect(src).toMatch(/command: opts\.command/);
    expect(src).toMatch(/url: opts\.url/);
    expect(src).toMatch(/rest: opts\.rest/);
  });

  it('no longer scans the positional args for a flag cac would have eaten', () => {
    expect(src).not.toMatch(/opts\.args\.indexOf\('--/);
  });
});
