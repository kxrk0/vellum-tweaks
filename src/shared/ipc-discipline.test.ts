import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Two rules CLAUDE.md calls non-negotiable, held as facts rather than as prose.
 *
 * The first: a channel is `IPC.Foo.Bar`, never a string. The second is the one
 * behind it — a DTO that crosses the boundary is defined once, in
 * `src/shared/types.ts`, and nowhere else.
 *
 * Both were broken, in the same subsystem and in the same way. `IndexWatcher`
 * exported its own `IndexProgress` (`{phase, indexed, total}`) and sent it on
 * the string `'index:progress'`, which is `IPC.Index.Progress` written out by
 * hand. `IndexingPipeline` sends the shared `{state, current, total}` on the
 * same channel. The settings row reads `progress.state`, so every watcher tick
 * arrived undefined — the row said the index was idle while it ran, and it
 * re-read the whole status once per batch.
 *
 * The same shape of bug in `gh/service.ts` (a second `GhPR`) left three tabs
 * of the pull-request overlay permanently empty and made every pull request
 * announce "Changes requested". Neither `npm run typecheck` nor
 * `check:contract` can see either one: both sides compile, and the gate
 * compares the preload against `host.ts` — not against what main returns.
 */

const ROOT = path.resolve(__dirname, '..', '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.tsx?$/.test(entry.name) && !rel.includes('.test.')) out.push(rel);
  }
  return out;
}

const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('a channel is a constant', () => {
  it('nothing in main sends on a string literal', () => {
    // `sendIfAlive(win, 'index:progress', …)` type-checks, matches the real
    // channel, and hides a second sender from every search for the constant.
    const offenders: string[] = [];
    for (const file of walk('src/main')) {
      const src = read(file);
      for (const m of src.matchAll(/(?:sendIfAlive\([^,]+|webContents)\s*,?\s*\.?send\(\s*(['"`])([^'"`]+)\1/g)) {
        offenders.push(`${file}: ${m[2]}`);
      }
      for (const m of src.matchAll(/sendIfAlive\([^,]+,\s*(['"`])([^'"`]+)\1/g)) {
        offenders.push(`${file}: ${m[2]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * Names that exist in `shared/types.ts` AND somewhere else, with the reason.
 *
 * A duplicate that agrees today is still the hazard: it is what lets a later
 * edit to one copy pass every check while the other keeps crossing the wire.
 * Shrinking this list means deleting the local copy and importing the shared
 * one — not adding an entry.
 */
const KNOWN_SHADOWS: Record<string, string> = {
  // Hand-mirrored on purpose, and CLAUDE.md says so: the renderer cannot
  // import main, and the CLI cannot import the renderer.
  AgentEvent: 'hand-mirrored in main, shared and the renderer',
  ModeId: 'hand-mirrored in modes.ts, shared, the renderer and the CLI',
  ProviderId: 'hand-mirrored in providers, shared, the renderer and the CLI',
  // Same name, genuinely different things: main's are the LSP wire protocol
  // and the SEARCH/REPLACE matcher, not the app's DTOs.
  LspLocation: "main's is the LSP protocol shape {uri, range}",
  SearchMatch: "main's is the SEARCH/REPLACE match, not a file-search hit",
  // Structurally identical duplicates. Each one is a deletion waiting to
  // happen; none of them has diverged yet.
  AgentDef: 'main widens mode to ModeId; shared keeps it a string',
  AppSettings: 'duplicate definition in main/settings',
  ArchRule: 'duplicate definition in main/architecture',
  ArchRuleKind: 'duplicate definition in main/architecture',
  ArchitectureConfig: 'duplicate definition in main/architecture',
  ChatSession: 'duplicate definition in main/persistence',
  CrashReport: 'duplicate definition in main/crash',
  DependencyGraph: 'duplicate definition in main/dependency-graph',
  GraphEdge: 'duplicate definition in main/dependency-graph',
  GraphNode: 'duplicate definition in main/dependency-graph',
  MCPServerConfig: 'duplicate definition in main/mcp',
  MCPServerStatus: 'duplicate definition in main/mcp',
  Recipe: 'duplicate definition in main/recipes',
  RecipeArgument: 'duplicate definition in main/recipes',
  RecipeStep: 'duplicate definition in main/recipes',
  DiffDecision: 'duplicate definition in the CLI bridge',
  InitState: 'declared in host.ts beside the interface that uses it',
  UiState: 'declared in host.ts beside the interface that uses it',
  ModelMetadataMsg: 'declared in host.ts beside the interface that uses it'
};

describe('a shared DTO is defined once', () => {
  const sharedNames = new Set(
    [...read('src/shared/types.ts').matchAll(/^export (?:interface|type) (\w+)/gm)].map(
      (m) => m[1]!
    )
  );

  it('has a lot of DTOs, so the scan below is worth something', () => {
    expect(sharedNames.size).toBeGreaterThan(150);
  });

  it('redefines none of them outside src/shared, beyond the documented list', () => {
    const found = new Map<string, string[]>();
    for (const dir of ['src/main', 'src/renderer', 'src/preload', 'src/cli']) {
      for (const file of walk(dir)) {
        for (const m of read(file).matchAll(/^export (?:interface|type) (\w+)/gm)) {
          const name = m[1]!;
          if (!sharedNames.has(name)) continue;
          found.set(name, [...(found.get(name) ?? []), file]);
        }
      }
    }
    const undocumented = [...found].filter(([name]) => !(name in KNOWN_SHADOWS));
    expect(
      undocumented.map(([name, files]) => `${name} (${files.join(', ')})`)
    ).toEqual([]);
  });

  it('does not keep an entry for a shadow that is gone', () => {
    const stillShadowed = new Set<string>();
    for (const dir of ['src/main', 'src/renderer', 'src/preload', 'src/cli']) {
      for (const file of walk(dir)) {
        for (const m of read(file).matchAll(/^export (?:interface|type) (\w+)/gm)) {
          if (sharedNames.has(m[1]!)) stillShadowed.add(m[1]!);
        }
      }
    }
    const stale = Object.keys(KNOWN_SHADOWS).filter((n) => !stillShadowed.has(n));
    expect(stale, 'these were cleaned up — drop them from the list').toEqual([]);
  });
});
