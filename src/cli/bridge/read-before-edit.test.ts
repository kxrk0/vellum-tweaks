import { describe, it, expect, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => require('node:os').tmpdir() } }));
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { writeToFileTool } from '../../main/tools/file-ops';
import { WorkspaceService } from '../../main/workspace/service';
import { FileStateTracker } from '../../main/agent/file-state-tracker';
import type { ToolContext } from '../../main/tools/types';

/**
 * The read-before-edit invariant, in the process that did not have it.
 *
 * CLAUDE.md states it without qualification: "Both write tools call
 * `ctx.fileStateTracker.hasBeenRead(path)`; if the file wasn't read first,
 * returns `isError: true` with a refusal message. This stops the model from
 * guessing at file contents."
 *
 * `ToolContext.fileStateTracker` is optional and the gate reads
 * `ctx.fileStateTracker && !ctx.fileStateTracker.hasBeenRead(…)` — so an
 * absent tracker does not fail loudly, it makes the whole invariant a no-op.
 * Neither CLI path built one: not `bridge/agent-bridge.ts` (the interactive
 * REPL) and not `sub-commands/task.ts`, whose `agentDeps` is nine keys with no
 * tracker among them. Both shipped that way.
 *
 * `npm run eval` drives `vellum task`. So every baseline in `evals/BASELINE.md`
 * was measured against a harness missing one of the properties the desktop app
 * is documented as having — including the partial-read gate, which exists
 * because a windowed read satisfied `hasBeenRead` and a whole-file write then
 * destroyed the 1,800 lines the model had never seen.
 *
 * Two tests, because they fail in different ways. The first shows the gate
 * only works when a tracker is present; the second is the one that would have
 * caught this, and it walks the CLI's own source.
 */

describe('the gate without a tracker', () => {
  const ctxWith = async (tracker?: FileStateTracker) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-rbe-'));
    const ws = new WorkspaceService();
    ws.setRoot(dir);
    await fs.writeFile(path.join(dir, 'app.ts'), 'the original content\n', 'utf-8');
    return {
      dir,
      ctx: {
        workspace: ws,
        ...(tracker ? { fileStateTracker: tracker } : {}),
        signal: new AbortController().signal,
        mainWindow: null,
        requestDiffApproval: async (r: { proposed: string }) => ({
          decision: 'apply' as const,
          content: r.proposed,
        }),
      } as unknown as ToolContext,
    };
  };

  it('refuses an unread overwrite when a tracker is there', async () => {
    const { ctx, dir } = await ctxWith(new FileStateTracker());
    const r = await writeToFileTool.execute({ path: 'app.ts', content: 'clobbered' }, ctx);
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/read/i);
    // And nothing was written.
    expect(await fs.readFile(path.join(dir, 'app.ts'), 'utf-8')).toContain('original');
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('is silently absent when there is none — which is what the CLI shipped', async () => {
    const { ctx, dir } = await ctxWith(undefined);
    const r = await writeToFileTool.execute({ path: 'app.ts', content: 'clobbered' }, ctx);
    // Not refused: the write reaches the diff stage and lands.
    expect(r.content).not.toMatch(/read .*first|has not been read/i);
    expect(await fs.readFile(path.join(dir, 'app.ts'), 'utf-8')).toBe('clobbered');
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('every Agent the CLI builds', () => {
  const files: string[] = [];
  (function walk(dir: string): void {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) files.push(p);
    }
  })(join(process.cwd(), 'src', 'cli'));

  /**
   * The object literal a constructor is actually handed.
   *
   * Grepping the FILE for the key is theatre: the declaration and the comment
   * explaining it both survive deleting the deps entry, so the gate stays
   * green while the tracker reaches nobody. Mutation said so — three wiring
   * mutants walked straight through the first version of this test.
   *
   * Either the argument is the literal (`new Compactor({ … })`) or it is an
   * identifier whose `const` declaration holds it. Both resolve to a brace
   * range, and the range is what gets searched.
   */
  const braceRange = (src: string, open: number): string => {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
    }
    return '';
  };

  /** Where `const <name> ... = {` opens its object, or -1. */
  const declarationBrace = (src: string, name: string): number => {
    for (const m of src.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)[^=\n]*=\s*\{/g)) {
      if (m[1] === name) return m.index! + m[0].length - 1;
    }
    return -1;
  };

  const argumentObjects = (src: string, ctor: RegExp): string[] => {
    const out: string[] = [];
    for (const m of src.matchAll(ctor)) {
      const after = m.index! + m[0].length;
      const arg = src.slice(after).match(/^\s*([A-Za-z_$][\w$]*|\{)/);
      if (!arg) continue;
      if (arg[1] === '{') {
        out.push(braceRange(src, after + arg[0].length - 1));
        continue;
      }
      const open = declarationBrace(src, arg[1]!);
      if (open < 0) continue;
      out.push(braceRange(src, open));
    }
    return out;
  };

  const missing = (ctor: RegExp): string[] => {
    const bare: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf-8').replace(/\r\n/g, '\n');
      for (const obj of argumentObjects(src, ctor)) {
        if (/\bfileStateTracker\b/.test(obj)) continue;
        bare.push(f.split(/[\\/]/).slice(-2).join('/'));
      }
    }
    return bare;
  };

  it('is given a file-state tracker, or the invariant is a no-op there', () => {
    const bare = missing(/new Agent\(/g);
    expect(bare, `CLI agents with no file-state tracker: ${bare.join(', ')}`).toEqual([]);
  });

  it('hands the same tracker to the Compactor, or pruned reads are never forgotten', () => {
    // `forgetPrunedReads` returns early without one, so compaction would clip
    // the file content the invariant stands on while the tracker went on
    // saying the file was read - the exact failure the desktop side fixed.
    const bare = missing(/new (?:Compactor|CompactorClass)\(/g);
    expect(bare, `CLI compactors with no file-state tracker: ${bare.join(', ')}`).toEqual([]);
  });
});
