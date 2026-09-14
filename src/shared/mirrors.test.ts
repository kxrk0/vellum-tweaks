import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The hand-mirrored types, held to the same shape.
 *
 * Three copies of ModeId, three of AgentEvent, and a preload bridge whose
 * interface the renderer re-declares by hand: none of them are derived from
 * each other, and tsc cannot see across the process boundary to tell when
 * one drifts. This session alone found four hand-copied provider maps that
 * had drifted into a real bug; the tool registry has a test that fails past
 * twenty entries for the same reason. These fail the moment a copy is edited
 * without the others — which is the only moment anyone would look.
 */

const ROOT = path.resolve(__dirname, '..', '..');
/**
 * Source, in one newline convention.
 *
 * Every extractor below ends its window at a blank line — and on this
 * checkout (`core.autocrlf=true`) a blank line is CR LF CR LF, so the window
 * never closed: the AgentEvent union ran to the end of the file and the test
 * compared two files' worth of unrelated string literals. Whether a given
 * file is CRLF in the working tree is an accident of which tool last wrote
 * it, which is exactly what a test must not depend on.
 */
const read = (rel: string): string =>
  fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

/** String-literal members of `export type <name> =` — the union's alternatives. */
function unionMembers(source: string, typeName: string): string[] {
  const start = source.indexOf(`export type ${typeName} =`);
  if (start === -1) throw new Error(`no export type ${typeName}`);
  // The union ends at the first blank line or the next top-level declaration.
  const rest = source.slice(start);
  const end = rest.search(/\n\n|\nexport |\n\/\*\*/);
  const body = end === -1 ? rest : rest.slice(0, end);
  return [...body.matchAll(/'([^']+)'/g)].map((m) => m[1]!).sort();
}

/** The `type: '…'` discriminants of an AgentEvent union. */
function eventTypes(source: string): string[] {
  const start = source.indexOf('export type AgentEvent =');
  if (start === -1) throw new Error('no export type AgentEvent');
  const rest = source.slice(start);
  const end = rest.search(/\n\n(?:export |\/\*\*|\/\/)/);
  const body = end === -1 ? rest : rest.slice(0, end);
  return [...new Set([...body.matchAll(/type:\s*'([^']+)'/g)].map((m) => m[1]!))].sort();
}

/** Top-level `name: {` namespaces of the preload `api` object / host interface. */
function namespaces(source: string, from: string, to: string): string[] {
  const start = source.indexOf(from);
  if (start === -1) throw new Error(`anchor missing: ${from}`);
  const stop = source.indexOf(to, start);
  const body = source.slice(start, stop === -1 ? undefined : stop);
  return [...body.matchAll(/^ {2}([a-zA-Z][a-zA-Z0-9]*): \{/gm)].map((m) => m[1]!).sort();
}

describe('ModeId is the same union in all three copies', () => {
  const main = unionMembers(read('src/main/agent/modes.ts'), 'ModeId');
  const shared = unionMembers(read('src/shared/types.ts'), 'ModeId');
  const renderer = unionMembers(read('src/renderer/src/lib/types.ts'), 'ModeId');

  it('main ↔ shared', () => expect(main).toEqual(shared));
  it('shared ↔ renderer', () => expect(shared).toEqual(renderer));
  // Not a count — the catalogue's size is locked in registry.test.ts, and it
  // has moved once already (thirteen modes to three). This only asserts the
  // extractor above actually found a union to compare.
  it('found something to compare', () => expect(main.length).toBeGreaterThan(0));
});

describe('AgentEvent carries the same event types in all three copies', () => {
  const main = eventTypes(read('src/main/agent/agent.ts'));
  const shared = eventTypes(read('src/shared/types.ts'));
  const renderer = eventTypes(read('src/renderer/src/lib/types.ts'));

  it('main ↔ shared', () => expect(main).toEqual(shared));
  it('shared ↔ renderer', () => expect(shared).toEqual(renderer));
  it('is not empty', () => expect(main.length).toBeGreaterThan(10));
});

describe('the renderer\'s hand-written VellumCodeApi mirrors the preload bridge', () => {
  const preload = namespaces(read('src/preload/index.ts'), 'const api = {', 'contextBridge.exposeInMainWorld');
  const host = namespaces(read('src/renderer/src/lib/host.ts'), 'export interface VellumCodeApi {', '\n}\n');

  it('every preload namespace is declared in host.ts', () => {
    const missing = preload.filter((n) => !host.includes(n));
    expect(missing, 'in preload but not in host.ts').toEqual([]);
  });

  it('host.ts declares nothing the preload does not expose', () => {
    const phantom = host.filter((n) => !preload.includes(n));
    expect(phantom, 'in host.ts but not in preload').toEqual([]);
  });
});
