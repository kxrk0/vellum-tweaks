import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { IndexingPipeline } from './pipeline';

/**
 * The index refused to run and told nobody who was listening.
 *
 * Measured on this machine, 2026-09-22, straight out of `vec_index`:
 *
 *   vellum-code-dev  274 chunks, across TWO workspaces, both last written
 *                    2026-09-02 — and neither is a registered project
 *   vellum-code      0 chunks, 12 chats
 *   projects.json    RawAccel, global-brain
 *
 * So neither project the user actually works in has a single chunk, and
 * `search_code` has been answering from an empty store in both of them for
 * three weeks. `fullPass` explains it in one line — with no embedder it sets
 * `error` and broadcasts `'No embedder configured.'` — and that broadcast is
 * the whole of the explanation.
 *
 * It fires at BOOT. `CodebaseIndexRow` subscribes when Settings → General is
 * opened, which is minutes later at best, so the message goes to a channel
 * nobody is on yet and is gone. Opening the panel afterwards shows an empty
 * index and no reason: the STATE survives (`progress.state === 'error'`), the
 * REASON does not.
 *
 * So the status carries it. Same shape as `CliMcpSummary.failure`,
 * `ListOutcome.failure` and `PermissionRuleSet.health`: a reader must be able
 * to tell "nothing indexed" from "nothing could be indexed, and here is why".
 */

const MAIN = path.resolve(__dirname, '..');
const read = (rel: string) => stripComments(fs.readFileSync(path.join(MAIN, rel), 'utf8'));

describe('the reason the index did not run survives the broadcast', () => {
  it('the pipeline keeps the last error, it does not only shout it', () => {
    const src = read('index/pipeline.ts');
    // Every place it broadcasts an error must also record one, or the panel
    // is back to catching it live or not at all.
    const shouts = [...src.matchAll(/this\.broadcast\(IPC\.Index\.Error, ([^)]+)\)/g)];
    expect(shouts.length, 'nothing broadcasts an index error any more').toBeGreaterThan(0);
    for (const m of shouts) {
      const around = src.slice(Math.max(0, m.index! - 200), m.index! + 200);
      expect(around, `a broadcast with no record: ${m[0]}`).toMatch(/this\.lastError\s*=/);
    }
  });

  it('and clears it when a pass gets going, so it is not stuck forever', () => {
    const src = read('index/pipeline.ts');
    const at = src.indexOf('private async fullPass');
    const body = src.slice(at, at + 1400);
    expect(body).toMatch(/this\.lastError\s*=\s*null/);
  });

  it('the status answers with it, because that is what the panel reads on mount', () => {
    expect(read('index/pipeline.ts')).toMatch(/lastError\b/);
    const types = stripComments(
      fs.readFileSync(path.resolve(MAIN, '..', 'shared', 'types.ts'), 'utf8')
    );
    const at = types.indexOf('export interface IndexStatus');
    const body = types.slice(at, types.indexOf('\n}', at));
    expect(body, 'IndexStatus does not carry the reason').toMatch(/lastError\??:/);
  });

  it('and the panel seeds itself from the status rather than only subscribing', () => {
    const src = stripComments(
      fs.readFileSync(
        path.resolve(MAIN, '..', 'renderer', 'src', 'components', 'settings', 'CodebaseIndexRow.tsx'),
        'utf8'
      )
    );
    // The live subscription stays — it is how a failure DURING a run arrives.
    expect(src).toMatch(/index\.onError\(/);
    // What was missing is the other half: the error the panel was not open for.
    expect(src).toMatch(/setError\([^)]*lastError/);
  });
});

/**
 * And the behaviour itself, driven through the real pipeline.
 *
 * The source gates above hold the wiring; this is the fact they are wiring:
 * a pass that cannot run leaves a reason behind, and the next one that can
 * clears it. Without this case a `getLastError` that always answered null
 * passed everything.
 */
describe('a pass with no embedder', () => {

  const build = () =>
    new IndexingPipeline(
      {} as never,
      { dropOtherModels: () => 0, setWorkspace: () => {}, codePaths: () => [], deleteByPath: () => 0 } as never,
      { getAllFiles: async () => [], resolvePath: (p: string) => p, getRoot: () => '/w' } as never,
      { isDestroyed: () => true, webContents: { send: () => {} } } as never
    );

  it('records why, instead of only broadcasting it', async () => {
    const p = build();
    expect(p.getLastError()).toBeNull();
    await p.runFullReindex();
    // The exact sentence a user opening Settings hours later needs to see.
    expect(p.getLastError()).toMatch(/embedder/i);
  });

  it('and a pass that gets going clears it', async () => {
    const p = build();
    await p.runFullReindex();
    expect(p.getLastError()).not.toBeNull();
    p.setEmbedder({
      modelId: 'm',
      displayName: 'stub',
      embed: async (texts: string[]) => texts.map(() => [0]),
    } as never);
    await p.runFullReindex();
    // No files, so nothing failed — and the old reason must not outlive it.
    expect(p.getLastError()).toBeNull();
  });
});
