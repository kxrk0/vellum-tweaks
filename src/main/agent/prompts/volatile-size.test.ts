import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { buildVolatileContext } from './system';
import { buildFileMap } from './file-map';

/**
 * The per-turn floor has two halves and only one of them was ever measured.
 *
 * `tools/size.test.ts` prices the tool definitions (~2.5k tokens on every
 * request) and fails if a description runs away. The other half is this block:
 * the workspace signals `agent.ts` appends to the LAST message on every single
 * turn — file map, churn, core files, working set, git, preview, hints. It is
 * deliberately outside the cacheable system prompt (`prefix-stability.test.ts`
 * enforces that), which means no provider's prompt cache ever pays for it: it
 * is billed fresh, every turn, for the life of the session.
 *
 * Nothing measured it. A signal added here is a tax on every turn of every
 * conversation, and it would show up only in the bill. This prints the number
 * and the per-signal breakdown so it shows up in the diff instead.
 *
 * Like size.test.ts, the ceiling is loose on purpose — it exists to catch a
 * block that quietly doubled, not to argue with an honest addition.
 */

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'release', 'coverage']);

let cachedFiles: string[] | null = null;
/** Repo-relative paths, the same input `WorkspaceService.getAllFiles` feeds the map. */
function walkRepo(): string[] {
  if (cachedFiles) return cachedFiles;
  const out: string[] = [];
  const visit = (dir: string, rel: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') && e.name !== '.vellum') continue;
      if (SKIP_DIRS.has(e.name)) continue;
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) visit(path.join(dir, e.name), child);
      else out.push(child);
    }
  };
  visit(REPO_ROOT, '');
  cachedFiles = out;
  return out;
}

/** A mid-task turn in this repository: every signal populated, none extreme. */
function realisticArgs(fileMap: string): Parameters<typeof buildVolatileContext>[0] {
  return {
    workingSet: [
      'src/main/tools/file-ops.ts',
      'src/main/tools/file-ops.test.ts',
      'src/main/agent/file-state-tracker.ts',
      'src/main/tools/trim-output.ts',
    ],
    churn: Array.from({ length: 8 }, (_, i) => `src/main/some/path/module-${i}.ts (${40 - i * 3} changes)`),
    coreFiles: Array.from({ length: 8 }, (_, i) => `src/shared/module-${i}.ts ← ${90 - i * 9} importers`),
    toolHints: ['`replace_in_file` has failed 40% of its 12 calls here on this model — prefer `write_to_file` here.'],
    devServers: ['http://localhost:5173'],
    activePreview: { url: 'http://localhost:5173', errors: ['TypeError: x is not a function'] },
    gitConnection: {
      branch: 'main',
      upstream: 'origin/main',
      ahead: 31,
      behind: 0,
      remotes: ['origin https://example.test/repo.git'],
      login: 'someone',
      gap: null,
    },
    fileMap,
  };
}

const tokens = (chars: number): number => Math.round(chars / 4);

describe('volatile context footprint', () => {
  it('reports what the per-turn workspace block costs, and what each signal costs', () => {
    const files = walkRepo();
    const fileMap = buildFileMap(files);
    const args = realisticArgs(fileMap);
    const full = buildVolatileContext(args);

    const lines: string[] = [
      `[volatile] ${files.length} files in map source, ${(full.length / 1024).toFixed(1)} KB, ~${tokens(full.length)} tokens/turn`,
    ];
    // Price each signal by removing it — cheaper to read than to reason about,
    // and it catches a section whose heading costs more than its content.
    for (const key of [
      'fileMap', 'churn', 'coreFiles', 'workingSet', 'gitConnection', 'activePreview', 'toolHints', 'devServers',
    ] as const) {
      const stripped = { ...args, [key]: Array.isArray(args[key]) ? [] : undefined };
      const delta = full.length - buildVolatileContext(stripped).length;
      lines.push(`[volatile]   ${key.padEnd(15)} ${String(delta).padStart(6)} chars  ~${tokens(delta)} tokens`);
    }
    console.info(lines.join('\n'));

    // ~4k tokens. Twice what the tool definitions cost, which is already the
    // largest fixed block; past this the per-turn floor is the conversation.
    expect(full.length).toBeLessThan(16 * 1024);
  });

  it('an empty turn pays for nothing', () => {
    // No session signals → no headings. A turn with nothing to say should not
    // carry an empty `<workspace-context>` wrapper.
    expect(buildVolatileContext({})).toBe('');
  });

  it('does not send a second, worse map when the brain already supplied one', () => {
    // `map.md` rides in the CACHEABLE half and says strictly more:
    //   src/main/tools — 49 files · entry types.ts — Implements built-in tool…
    //   src/main/tools/ (50)
    // Sending both put the poorer copy in the half that is never cached.
    const fileMap = buildFileMap(walkRepo());
    const args = realisticArgs(fileMap);

    const withoutBrain = buildVolatileContext(args);
    const withBrain = buildVolatileContext({ ...args, hasProjectMap: true });

    expect(withoutBrain).toContain('## Workspace map');
    expect(withBrain).not.toContain('## Workspace map');

    const saved = withoutBrain.length - withBrain.length;
    console.info(
      `[volatile] project map present: ${withBrain.length} chars (~${tokens(withBrain.length)} tokens/turn), ` +
        `saves ${saved} chars (~${tokens(saved)} tokens/turn)`
    );
    // Everything else the turn is about survives.
    expect(withBrain).toContain('file-ops.ts');
  });

  it('tightContext drops the repo-wide survey once there is a working set', () => {
    const fileMap = buildFileMap(walkRepo());
    const args = realisticArgs(fileMap);
    const full = buildVolatileContext(args);
    const tight = buildVolatileContext({ ...args, tightContext: true });

    expect(tight.length).toBeLessThan(full.length);
    // The task's own files survive the trim; the survey does not.
    expect(tight).toContain('file-ops.ts');
  });
});
