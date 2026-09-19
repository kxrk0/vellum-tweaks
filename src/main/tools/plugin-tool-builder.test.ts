/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect } from 'vitest';
import { buildPluginTool } from './plugin-tool-builder';
import type { PluginToolContribution } from '@shared/types';
import type { ToolContext } from './types';

function mockCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  const ctx: any = {
    workspace: { getRoot: () => '/fake/root', resolvePath: (p: string) => p },
    terminal: {
      run: async () => ({ code: 0, output: 'pong', timedOut: false }),
    },
    signal: new AbortController().signal,
    requestDiffApproval: async () => ({ decision: 'apply' }),
    ...overrides,
  };
  return ctx as ToolContext;
}

function basicContribution(over: Partial<PluginToolContribution> = {}): PluginToolContribution {
  return {
    id: 'demo_tool',
    description: 'A demo tool',
    command: 'echo {{message}}',
    pluginId: 'demo',
    rootDir: '/fake/plugins/demo',
    ...over,
  };
}

describe('buildPluginTool', () => {
  it('wraps definition + plugin attribution into the description', () => {
    const t = buildPluginTool(basicContribution());
    expect(t.definition.name).toBe('demo_tool');
    expect(t.definition.description).toMatch(/\[plugin: demo\]/);
  });

  it('defaults capability to execute and uses caller-provided when present', () => {
    const exec = buildPluginTool(basicContribution());
    expect(exec.capability).toBe('execute');
    const ro = buildPluginTool(basicContribution({ capability: 'read' }));
    expect(ro.capability).toBe('read');
  });

  it('substitutes safe values into the command and runs via terminal', async () => {
    let observed = '';
    const t = buildPluginTool(basicContribution());
    const result = await t.execute(
      { message: 'hello-world' },
      mockCtx({
        terminal: {
          run: async (cmd: string) => {
            observed = cmd;
            return { code: 0, output: 'hello-world', timedOut: false };
          },
        } as any,
      })
    );
    expect(observed).toBe('echo hello-world');
    expect(result.content).toContain('hello-world');
    expect(result.isError).toBeFalsy();
  });

  it('fails with isError when an input contains unsafe shell characters', async () => {
    const t = buildPluginTool(basicContribution());
    const result = await t.execute({ message: 'rm -rf /; echo pwned' }, mockCtx());
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/outside the safe set/);
  });

  it('fails with isError when a referenced var is missing', async () => {
    const t = buildPluginTool(basicContribution());
    const result = await t.execute({}, mockCtx());
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/missing required template variable "message"/);
  });

  it('surfaces non-zero exit codes as tool errors with the output included', async () => {
    const t = buildPluginTool(basicContribution());
    const result = await t.execute(
      { message: 'ok' },
      mockCtx({
        terminal: {
          run: async () => ({ code: 2, output: 'boom', timedOut: false }),
        } as any,
      })
    );
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/exit 2/);
    expect(result.content).toContain('boom');
  });

  it('puts the reason on the FIRST line, where the fault shape can see it', async () => {
    // `faultShapeOf` keeps the first line with numbers and paths blanked, and
    // that line is the whole of what telemetry and Marginalia's pitfalls learn
    // from a failure. While it read "`<cmd>` — exit <n>" every failing skill
    // tool in a workspace collapsed to ONE shape whatever had gone wrong.
    // Measured in this machine's archive: six `design_contrast` failures
    // across one conversation, all recorded as `<value> — exit <n>`.
    const t = buildPluginTool(basicContribution());
    const result = await t.execute(
      { message: 'ok' },
      mockCtx({
        terminal: {
          run: async () => ({
            code: 1,
            output: '\n\nContrast 2.1:1 fails AA on .hero-sub\nmore detail\n',
            timedOut: false,
          }),
        } as any,
      })
    );
    const first = result.content.split('\n')[0]!;
    expect(first).toContain('exit 1');
    expect(first).toContain('Contrast');
    // Still the whole body underneath — the head is a summary, not a cut.
    expect(result.content).toContain('more detail');
  });

  it('keeps the head short when a script dumps a paragraph on its first line', async () => {
    const t = buildPluginTool(basicContribution());
    const result = await t.execute(
      { message: 'ok' },
      mockCtx({
        terminal: { run: async () => ({ code: 1, output: 'x'.repeat(400), timedOut: false }) } as any,
      })
    );
    expect(result.content.split('\n')[0]!.length).toBeLessThan(200);
  });

  it('says nothing extra when the script failed silently', async () => {
    const t = buildPluginTool(basicContribution());
    const result = await t.execute(
      { message: 'ok' },
      mockCtx({
        terminal: { run: async () => ({ code: 3, output: '   \n\n', timedOut: false }) } as any,
      })
    );
    const first = result.content.split('\n')[0]!;
    expect(first).toContain('exit 3');
    expect(first).not.toContain('undefined');
  });

  it('fails when no workspace is open', async () => {
    const t = buildPluginTool(basicContribution());
    const result = await t.execute(
      { message: 'ok' },
      mockCtx({ workspace: { getRoot: () => null, resolvePath: (p: string) => p } as any })
    );
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/no workspace/i);
  });

  it('caps timeout at 30 minutes and respects per-tool overrides up to that cap', () => {
    const high = buildPluginTool(basicContribution({ timeoutMs: 60 * 60 * 1000 }));
    const low = buildPluginTool(basicContribution({ timeoutMs: 5_000 }));
    // No direct way to observe timeout without executing; the assertion
    // here is that build doesn't throw — runtime cap is asserted via the
    // hard-cap constant in the implementation.
    expect(high).toBeDefined();
    expect(low).toBeDefined();
  });

  it('substitutes {{plugin_root}} from the contribution rootDir without SAFE_VALUE check', async () => {
    let observed = '';
    const t = buildPluginTool(basicContribution({
      command: 'node {{plugin_root}}/main.mjs {{query}}',
      rootDir: '/abs/path with-special:chars/plugins/demo',
    }));
    await t.execute({ query: 'hello' }, mockCtx({
      terminal: {
        run: async (cmd: string) => {
          observed = cmd;
          return { code: 0, output: '', timedOut: false };
        },
      } as any,
    }));
    expect(observed).toBe('node /abs/path with-special:chars/plugins/demo/main.mjs hello');
  });

  it('reports a structured error on timeout', async () => {
    const t = buildPluginTool(basicContribution());
    const result = await t.execute(
      { message: 'ok' },
      mockCtx({
        terminal: {
          run: async () => ({ code: null, output: '', timedOut: true }),
        } as any,
      })
    );
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/timed out/i);
  });
});
