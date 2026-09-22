import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * `ToolContext` is the socket board a tool plugs into, and half of it led
 * nowhere.
 *
 * The registry went from 118 tools to seventeen, and the subsystems behind the
 * removed ones stayed — correctly, they still serve the UI and the main
 * process. What also stayed was their SOCKETS: `ctx.git`, `ctx.gh`,
 * `ctx.snapshotStore`, `ctx.vectorStore`, `ctx.dnaScanner`,
 * `ctx.dependencyGraph`, `ctx.composerQueue`, `ctx.backgroundManager`,
 * `ctx.memory`, `ctx.indexEmbedder`, `ctx.mcpManager`, `ctx.chatPersistence`,
 * `ctx.compactor` and `ctx.diagnostics` — fourteen of thirty-one fields that
 * `agent.ts` copied into every context it built and no tool ever read.
 *
 * A dead field is not free here. This guide's own Quick Reference sends a
 * tool author to `ToolContext` to see what a tool may use, and every one of
 * those fields is filled by the DESKTOP and by no other host. Reaching for
 * one compiles, answers `undefined` in a terminal, and ships the optional-dep
 * bug this repository has now fixed for `fileStateTracker`, `skillLoader`,
 * `privacy`, `sessions` and `secrets` — five times, each one silent.
 *
 * So the board carries only live sockets, and this is what keeps it that way.
 */

const MAIN = path.resolve(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

function contextFields(): string[] {
  const src = stripComments(fs.readFileSync(path.join(MAIN, 'tools', 'types.ts'), 'utf8'));
  const at = src.indexOf('export interface ToolContext');
  expect(at).toBeGreaterThan(-1);
  const body = src.slice(at, src.indexOf('\n}', at));
  return [...body.matchAll(/^\s{2}(\w+)\??:/gm)].map((m) => m[1]!);
}

describe('every ToolContext field has a reader', () => {
  // Production sources only. A field read by nothing but its own test is a
  // socket with no tool in it, which is the thing being measured.
  const blob = walk(MAIN)
    .filter((f) => !f.endsWith(path.join('tools', 'types.ts')))
    .map((f) => stripComments(fs.readFileSync(f, 'utf8')))
    .join('\n');

  it('finds the interface, or it is measuring nothing', () => {
    expect(contextFields().length).toBeGreaterThan(10);
  });

  it('and no field is a socket for a tool that no longer exists', () => {
    const dead = contextFields().filter(
      (f) => !new RegExp(`\\b(ctx|context|toolCtx)\\??\\.${f}\\b`).test(blob)
    );
    expect(dead).toEqual([]);
  });
});
