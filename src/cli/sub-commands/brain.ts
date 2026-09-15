/**
 * marginalia — `vellum marginalia [build|refresh|status]` (alias: `brain`).
 *
 * The same BrainStore the desktop app drives, on the same files. It exists
 * here for two reasons: the CLI is a first-class target of this product, and
 * an A/B of whether Marginalia actually helps has to be runnable from a script
 * (`npm run eval -- --brain`) rather than from a button.
 *
 * `build` writes the deterministic sections always. It distils the other two
 * only when a provider and model are named — `--provider ollama --model
 * gpt-oss:120b-cloud`. There is no default: distillation spends a turn of a
 * model, and a command that picks one for you is a command that spends your
 * money on a choice you did not make. The app's button uses whatever model
 * the user is working with; here, you say it out loud.
 */

import fs from 'node:fs';
import type { BrainSectionStatus } from '@shared/types';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface BrainOptions {
  workspace: string;
  action: 'build' | 'refresh' | 'status';
  /** Distil seams and decisions on this model. Omitted → deterministic only. */
  provider?: string;
  model?: string;
  /** Run the project's checks once and record whether they pass here. */
  verifyCommands?: boolean;
}

function srcUrl(rel: string): string {
  return pathToFileURL(path.join(import.meta.dirname, '..', '..', 'main', rel)).href;
}

export async function runBrain(opts: BrainOptions): Promise<void> {
  if (!fs.existsSync(opts.workspace) || !fs.statSync(opts.workspace).isDirectory()) {
    console.error(`Workspace is not a directory: ${opts.workspace}`);
    process.exitCode = 1;
    return;
  }

  const wsMod = await import(srcUrl('workspace/service.ts'));
  const workspace = new wsMod.WorkspaceService();
  workspace.setRoot(opts.workspace);

  const parserMod = await import(srcUrl('dependency-graph/parser.ts'));
  const gitMod = await import(srcUrl('git/service.ts'));
  const factsMod = await import(srcUrl('brain/workspace-facts.ts'));
  const storeMod = await import(srcUrl('brain/brain-store.ts'));

  const parser = new parserMod.DependencyGraphParser(workspace);
  const gitService = new gitMod.GitService();
  // The graph is built once, here, rather than watched: a command that exits
  // has no use for a watcher, and the store only ever reads `current()`.
  const graph = opts.action === 'build' ? await parser.build().catch(() => null) : null;

  // Distillation is opt-in and explicit. Both halves have to be named: a
  // provider without a model cannot be called, and a model without a provider
  // cannot be routed.
  const distilling = Boolean(opts.provider && opts.model);
  let activeModel: { model: string; family: string } | null = null;
  let callModel: (system: string, user: string) => Promise<string> = async () => {
    throw new Error('No provider and model given — pass --provider and --model to distil.');
  };

  if (distilling) {
    const profileMod = await import(srcUrl('providers/model-profile.ts'));
    const callMod = await import(srcUrl('brain/model-call.ts'));
    const secretMod = await import(
      pathToFileURL(path.join(import.meta.dirname, '..', 'bridge', 'secret-store.ts')).href
    );
    const provider = opts.provider as string;
    const model = opts.model as string;
    if (!secretMod.hasKey(provider)) {
      console.error(`No API key for ${provider}. Run: vellum keys set ${provider} <key>`);
      process.exitCode = 1;
      return;
    }
    activeModel = { model, family: profileMod.familyForModel(provider, model) };
    callModel = callMod.makeActiveModelCall({
      selection: () => ({ provider, model }),
      apiKey: async () => secretMod.readSecret(provider),
    });
  }

  const store = new storeMod.BrainStore({
    root: () => opts.workspace,
    graph: () => graph,
    churn: () => factsMod.brainChurn(gitService, opts.workspace),
    manifest: () => factsMod.readManifest(opts.workspace),
    sourceFiles: async () => (await workspace.getAllFiles()).map((f: { path: string }) => f.path),
    activeModel: () => activeModel,
    callModel: (system: string, user: string) => callModel(system, user),
    now: () => Date.now(),
  });

  if (opts.action === 'status') {
    const status = await store.status();
    if (!status.exists) {
      console.log('No Marginalia written for this workspace.');
      return;
    }
    for (const section of status.sections as BrainSectionStatus[]) {
      const stale = section.stale > 0 ? `, ${section.stale} stale` : '';
      const by = section.model ? ` (${section.model})` : '';
      console.log(`${section.section.padEnd(10)} ${section.claims} claims${stale}${by}${section.note ? ` — ${section.note}` : ''}`);
    }
    return;
  }

  if (opts.action === 'refresh') {
    const result = await store.refresh();
    console.log(`Re-anchored ${result.reanchored}, newly stale ${result.stale}, cleared ${result.cleared}.`);
    return;
  }

  const report = await store.build({ verifyCommands: opts.verifyCommands === true });
  const total = report.sections.reduce((sum: number, s: BrainSectionStatus) => sum + s.claims, 0);
  console.log(`Marginalia written in ${path.join(opts.workspace, '.vellum', 'brain')} — ${total} notes.`);
  if (report.deterministicOnly) {
    console.log('Deterministic sections only. Pass --provider and --model to distil seams and decisions.');
  } else {
    console.log(
      `Distilled on ${report.model}: ${report.kept} of ${report.offered} claims survived the anchor check.`
    );
  }
}
