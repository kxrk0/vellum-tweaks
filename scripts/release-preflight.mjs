#!/usr/bin/env node
/**
 * What a release needs from this machine, asked BEFORE the build.
 *
 * `npm run release` builds and packages for about ten minutes and only then
 * reaches `publish-release.mjs`, which needs the archive credential, the
 * update-signing key and the feed's SSH key; the tag and main are pushed
 * after that. On 2026-09-30 gh had lost its login: the build finished, the
 * publish stopped on the archive guard, and the push that followed opened
 * two Git Credential Manager windows on the user's screen. Every one of
 * these is a file or a non-interactive command — nothing here prompts.
 *
 * Exits 1 with every problem named; the same checks guard the publish step,
 * which keeps its own (this only makes them early).
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { signingKeyPath } from './update-signing.mjs';

/** The feed's SSH key: VELLUM_FEED_KEY, else the one this machine deploys with. */
export function feedKeyPath() {
  return process.env.VELLUM_FEED_KEY || join(homedir(), '.ssh', 'vellumcode_vds');
}

/** The archive credential: GH_TOKEN, else gh's own login; null when neither answers. */
export function archiveToken() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim() || null;
  } catch {
    return null;
  }
}

/** A git remote reachable without a prompt of any kind: null when it is, git's reason when not. */
export function originReach(cwd = process.cwd()) {
  try {
    execFileSync('git', ['ls-remote', '--exit-code', 'origin', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
    });
    return null;
  } catch (err) {
    const stderr = String(err?.stderr ?? '').trim().split('\n').filter(Boolean).pop();
    return stderr || (err instanceof Error ? err.message : String(err));
  }
}

/** Every problem, worded with its fix. Pure: the facts come in. */
export function preflightProblems(f) {
  const problems = [];
  if (!f.skipArchive && !f.archiveToken) {
    problems.push('No GH_TOKEN and `gh auth token` does not answer — the archive cannot be written. Run `gh auth login` (or set GH_TOKEN).');
  }
  if (!f.signingKeyExists) {
    problems.push(`The update-signing key is missing (${f.signingKey}). Never regenerate it — installed copies trust the old one; restore it from its backup.`);
  }
  if (!f.feedKeyExists) problems.push(`The feed's SSH key is missing (${f.feedKey}). Set VELLUM_FEED_KEY or restore it.`);
  if (f.originProblem) {
    problems.push(`git cannot reach origin without a prompt: ${f.originProblem}. Run \`gh auth login\` and \`gh auth setup-git\`, then release again.`);
  }
  return problems;
}

function main() {
  const facts = {
    skipArchive: process.env.VELLUM_SKIP_ARCHIVE === '1',
    archiveToken: process.env.VELLUM_SKIP_ARCHIVE === '1' ? null : archiveToken(),
    signingKey: signingKeyPath(),
    signingKeyExists: existsSync(signingKeyPath()),
    feedKey: feedKeyPath(),
    feedKeyExists: existsSync(feedKeyPath()),
    originProblem: originReach(),
  };
  const problems = preflightProblems(facts);
  if (problems.length) {
    for (const p of problems) console.error(`[preflight] ${p}`);
    console.error('[preflight] Nothing was built.');
    process.exit(1);
  }
  console.log('[preflight] archive, signing key, feed key and origin all answer.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
