// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describeToolEvent } from '@/lib/tool-wording';
import type { ToolCallView } from '../stores/chat';

/**
 * Every registered tool says what it DID, not what it is called.
 *
 * `describeToolEvent` ends in a default branch that prints the raw tool id,
 * which is right for an MCP or plugin tool — we have no verb for one — and
 * wrong for a tool this repository ships, because nothing then tells the
 * reader anything the tool name did not. It drifts silently: the switch still
 * carried `semantic_search` and `find_similar_code`, two names retired in the
 * 118 → 17 cut, while the tool that replaced them (`search_code`) fell to the
 * default and rendered as `search_code` in the middle of a run of sentences
 * (user screenshot 2026-09-17). `take_screenshot` and `browser` were in the
 * same state.
 *
 * So the names come from the registry rather than from a list kept here: a
 * tool added to `ALL` without wording fails this test, which is the only
 * moment anyone is looking.
 */

const TOOLS_DIR = resolve(process.cwd(), 'src/main/tools');

/** The names in `registry.ts`'s `ALL`, read out of the source.
 *  The renderer cannot import the registry — it pulls in Electron and the
 *  whole main process — so this walks from the array to each tool's own
 *  module and takes the `name` its definition declares. */
function registeredToolNames(): string[] {
  const registry = readFileSync(resolve(TOOLS_DIR, 'registry.ts'), 'utf8');

  const start = registry.indexOf('const ALL: Tool[] = [');
  expect(start, 'registry.ts no longer declares `const ALL: Tool[] = [`').toBeGreaterThan(-1);
  const body = registry.slice(start, registry.indexOf('\n];', start));
  const idents = [...body.matchAll(/^\s*(\w+),\s*$/gm)].map((m) => m[1]!);
  expect(idents.length).toBeGreaterThan(10);

  const moduleOf = new Map<string, string>();
  for (const m of registry.matchAll(/import\s*\{([^}]+)\}\s*from\s*'\.\/([\w-]+)'/g)) {
    for (const raw of m[1]!.split(',')) {
      const ident = raw.trim().split(/\s+as\s+/).pop()!.trim();
      if (ident) moduleOf.set(ident, m[2]!);
    }
  }

  return idents.map((ident) => {
    const mod = moduleOf.get(ident);
    expect(mod, `no import for ${ident} in registry.ts`).toBeTruthy();
    const src = readFileSync(resolve(TOOLS_DIR, `${mod}.ts`), 'utf8');
    const at = src.indexOf(`export const ${ident}`);
    expect(at, `${mod}.ts does not export ${ident}`).toBeGreaterThan(-1);
    const name = /name:\s*'([\w-]+)'/.exec(src.slice(at))?.[1];
    expect(name, `${ident} in ${mod}.ts declares no definition name`).toBeTruthy();
    return name!;
  });
}

function call(name: string): ToolCallView {
  return {
    id: 't',
    name,
    partialJson: '',
    finalInput: {},
    status: 'success',
    createdAt: 0,
  } as ToolCallView;
}

describe('describeToolEvent', () => {
  const names = registeredToolNames();

  it('reads the tool names off the registry', () => {
    expect(names).toContain('read_file');
    expect(names).toContain('search_code');
    expect(names).toContain('attempt_completion');
  });

  it.each(names)('gives %s a sentence instead of its own id', (name) => {
    for (const live of [true, false]) {
      const sentence = describeToolEvent(call(name), live);
      expect(sentence, `${name} fell through to the default branch`).not.toBe(name);
      expect(sentence.trim().length).toBeGreaterThan(0);
      // The key itself surfacing means the dictionary has no entry for it.
      expect(sentence, `${name} rendered an unresolved i18n key`).not.toMatch(/^tool\.\w+\.(live|done)$/);
    }
  });

  it('still prints the raw id for a tool we have no verb for', () => {
    // An MCP or plugin tool: the name IS the only honest thing to show.
    expect(describeToolEvent(call('mcp__github__list_issues'), true)).toBe('mcp__github__list_issues');
  });
});

describe('a read says which part of the file it asked for', () => {
  const read = (input: Record<string, unknown>): string =>
    describeToolEvent({ ...call('read_file'), finalInput: { path: 'src/main/agent/agent.ts', ...input } }, false);

  it('names the symbol a symbol read asked for', () => {
    expect(read({ symbol: 'Agent.runLoop' })).toMatch(/agent\.ts › Agent\.runLoop$/);
  });

  it('writes a range the way a range is written', () => {
    expect(read({ start_line: 20, end_line: 34 })).toMatch(/agent\.ts:20–34$/);
    expect(read({ start_line: 600 })).toMatch(/agent\.ts:600–$/);
    expect(read({ end_line: 200 })).toMatch(/agent\.ts:1–200$/);
  });

  it('is just the file for a whole-file read', () => {
    expect(read({})).toMatch(/agent\.ts$/);
  });
});
