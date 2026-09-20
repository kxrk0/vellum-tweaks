import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from './strip-comments';

/**
 * A DTO nobody imports is not a contract.
 *
 * `shared/types.ts` is where the guide sends every reader to learn what
 * crosses the boundary, and `ipc-discipline.test.ts` holds the rule from the
 * other end: a second copy of a shared DTO is caught by NAME and, since
 * 2026-09-20, by BODY. Neither asks the simplest question — is the shared
 * declaration the one the two sides actually use?
 *
 * Measured when this landed, eight of 235 exported types were named nowhere
 * in `src` at all, and they were three different faults:
 *
 *  - `DiffExternalChangePayload` described a live broadcast that both ends
 *    typed INLINE as `{ id: string; path: string }`. An anonymous literal is
 *    invisible to a gate that compares declared types, so the DTO sat unused
 *    while the wire it documents went unchecked.
 *  - `ChatSessionsChangedPayload` was worse than unused: it declared
 *    `{ workspaceId, sessions: ChatSession[] }` for a channel that sends ONE
 *    `ChatSession`. A reader taking the shared file at its word got the
 *    wrong shape.
 *  - The rest outlived their features — self-review was removed in
 *    2026-08-17, the codemod tools with the 118-to-17 cut, and
 *    `RendererMessage` / `MainMessage` are a message-envelope protocol from
 *    before this app used IPC channels.
 *
 * Deliberately whole-file and whole-word rather than import-aware: a type can
 * be reached through a re-export or a namespace import, and the question here
 * is only whether the NAME appears anywhere outside its own declaration.
 */

const SRC = path.join(__dirname, '..');
const TYPES = path.join(__dirname, 'types.ts');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name) && !e.name.includes('.test.')) out.push(p);
  }
  return out;
}

const declarations = stripComments(fs.readFileSync(TYPES, 'utf-8'));
const declLines = declarations.split(/\r?\n/);

const exported = [
  ...declarations.matchAll(/^export\s+(?:interface|type|enum|const enum)\s+([A-Za-z0-9_]+)/gm),
].map((m) => m[1]!);

const elsewhere = walk(SRC)
  .filter((f) => f !== TYPES)
  .map((f) => stripComments(fs.readFileSync(f, 'utf-8')))
  .join('\n');

function names(code: string, name: string): boolean {
  return new RegExp(`(^|[^A-Za-z0-9_])${name}([^A-Za-z0-9_]|$)`).test(code);
}

/** Used as a member of another type in this same file. */
function usedInOwnFile(name: string): boolean {
  const own = new RegExp(`^export\\s+(?:interface|type|enum|const enum)\\s+${name}\\b`);
  return declLines.filter((l) => !own.test(l)).some((l) => names(l, name));
}

describe('every shared DTO is one somebody uses', () => {
  it('names no type that nothing anywhere refers to', () => {
    const unused = exported.filter(
      (n) => !names(elsewhere, n) && !usedInOwnFile(n)
    );
    expect(
      unused,
      `declared in shared/types.ts and named nowhere else:\n${unused.join('\n')}`
    ).toEqual([]);
  });

  it('read enough of both sides to mean anything', () => {
    // The guard on the guard: a declaration regex that stopped matching, or a
    // walk that found no files, would pass the check above in silence.
    expect(exported.length).toBeGreaterThan(150);
    expect(elsewhere.length).toBeGreaterThan(1_000_000);
  });
});
