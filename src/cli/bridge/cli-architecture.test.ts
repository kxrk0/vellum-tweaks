import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { stripComments } from '../../shared/strip-comments';
import { createCliArchitecture } from './cli-architecture';
import { probeArchitecture } from './arch-probe';

/**
 * `.vellum/architecture.yaml` in a terminal.
 *
 * The rules ride in the repository and both write tools read
 * `ctx.architectureValidator` before they propose a diff — an absent one is
 * not "no rules declared", it removes the check. A source gate in
 * `cli-agent-deps.test.ts` holds that both CLI paths HAND one over; this is
 * the other half, that what they hand over reads the right folder's file.
 *
 * The distinction has bitten here: `SpendManagerLike` named a method the
 * class does not have, so a manager that was built, loaded and pointed at
 * real data printed "(spend manager unavailable)" on every readout.
 */

const dirs: string[] = [];
/** Every loader this file builds — `setWorkspace` opens a chokidar watch. */
const built: Array<{ dispose(): void }> = [];
afterEach(async () => {
  // Closed BEFORE the folder goes, or the watch reports
  // `EPERM: operation not permitted, watch` as an unhandled error.
  for (const a of built.splice(0)) a.dispose();
  for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
});

const RULE = [
  'rules:',
  '  - id: domain-stays-pure',
  '    kind: forbidden-import',
  '    description: domain depends on nothing',
  '    severity: error',
  '    forbiddenImport:',
  '      source: "src/domain/**"',
  '      forbidden: "axios"',
  '',
].join('\n');

async function project(body: string | null): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-arch-'));
  dirs.push(dir);
  if (body !== null) {
    await fs.mkdir(path.join(dir, '.vellum'), { recursive: true });
    await fs.writeFile(path.join(dir, '.vellum', 'architecture.yaml'), body, 'utf8');
  }
  return dir;
}

/** The one method `ArchitectureValidator` needs from the graph. */
const graph = { dependents: () => [] };
const stubWindow = { isDestroyed: () => true, webContents: { send: () => {} } };

describe('createCliArchitecture', () => {
  it('answers null with no dependency graph, rather than a validator that throws', async () => {
    // `ArchitectureValidator` requires one for its import rules. A host
    // without a graph gets the absence the tools already handle, not a
    // validator that fails on the first rule it evaluates.
    const arch = await createCliArchitecture({}, null, stubWindow);
    expect(arch).toBeNull();
  });

  it('reads the rules of the folder it is pointed at', async () => {
    const dir = await project(RULE);
    const arch = await createCliArchitecture({ getRoot: () => dir }, graph, stubWindow);
    expect(arch, 'the modules did not load').not.toBeNull();
    built.push(arch!);
    arch!.setWorkspace(dir);
    await arch!.load();
    expect(arch!.ruleCount()).toBe(1);
    expect(arch!.lastError()).toBeNull();
  });

  it('a switch moves it to the new folder’s rules', async () => {
    // `/workspace` moved the root, the memory store, the snapshots and the
    // MCP config and left four subsystems reading the folder the session
    // started in. A rules file belongs to the folder.
    const withRules = await project(RULE);
    const without = await project(null);
    const arch = await createCliArchitecture({ getRoot: () => withRules }, graph, stubWindow);
    built.push(arch!);
    arch!.setWorkspace(withRules);
    await arch!.load();
    expect(arch!.ruleCount()).toBe(1);

    arch!.setWorkspace(without);
    await arch!.load();
    expect(arch!.ruleCount(), 'it kept the previous folder’s rules').toBe(0);
  });
});

describe('probeArchitecture', () => {
  it('waits for the read it starts, instead of reporting an empty folder', async () => {
    // `setWorkspace` kicks the load off without awaiting it — right for a
    // session with a turn two, wrong for a report that prints and exits. The
    // file cannot be read within the same tick, so a probe that skipped the
    // await would say `no rules declared` about a folder that has one.
    const dir = await project(RULE);
    const summary = await probeArchitecture(dir);
    expect(summary.available).toBe(true);
    expect(summary.ruleCount).toBe(1);
    expect(summary.failure).toBeNull();
  }, 30_000);

  it('a rules engine that could not be built is not a folder with no rules', async () => {
    // What a published install did before the bundling fix: every `await
    // import` into main threw. Reported with no reason it would print
    // "no rules declared", which is what a clean machine looks like.
    const dir = await project(RULE);
    const summary = await probeArchitecture(dir, async () => null);
    expect(summary.available).toBe(false);
    expect(summary.failure, 'an unbuildable engine reported nothing wrong').toBeTruthy();
  }, 30_000);

  it('carries the parse error through, so doctor can say the rules are off', async () => {
    const dir = await project('rules: oops\n');
    const summary = await probeArchitecture(dir);
    expect(summary.available).toBe(true);
    expect(summary.ruleCount).toBe(0);
    expect(summary.failure).toMatch(/not a list/);
  }, 30_000);
});

describe('where the CLI closes the rules watcher', () => {
  it('both paths dispose it on the way out', () => {
    // `setWorkspace` opens a chokidar watch on `.vellum/architecture.yaml`.
    // A `vellum task` is a command that exits and the REPL's shutdown ends in
    // `process.exit(0)`; an open watch is a handle either way, and the three
    // `EPERM: operation not permitted, watch` errors this suite produced
    // before the dispose landed are what that looks like from the inside.
    for (const rel of [
      ['bridge', 'agent-bridge.ts'],
      ['sub-commands', 'task.ts'],
    ]) {
      const src = stripComments(
        readFileSync(path.join(process.cwd(), 'src', 'cli', ...rel), 'utf-8')
      );
      expect(
        /architecture\?\.dispose\(\)/.test(src),
        `${rel.join('/')} leaves the rules watcher open`
      ).toBe(true);
    }
  });

  it('and the dispose they call reaches the loader', () => {
    // A `dispose` that does nothing satisfies every call site above.
    // Vitest REPORTS an unhandled watcher error without failing on it,
    // so the runtime would not have said so either.
    const src = stripComments(
      readFileSync(path.join(process.cwd(), 'src', 'cli', 'bridge', 'cli-architecture.ts'), 'utf-8')
    );
    expect(src).toMatch(/dispose:\s*\(\)\s*=>\s*loader\.dispose\(\)/);
  });
});
