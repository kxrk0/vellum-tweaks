/**
 * chat — boots the interactive Ink TUI. Phase 1 ships a welcome card +
 * prompt with no agent wiring (Enter echoes the typed text). Phase 2
 * swaps the echo for an Agent.sendMessage() bridge.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import React from 'react';
import { render } from 'ink';
import { App } from '../repl/App';
import type { ChatOptions } from '../types';

function readPkgVersion(rootDir: string): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * Read the latest 3 commit subjects from the workspace's git log
 * (when a `.git` is present). Used for the welcome card's "What's
 * new" section so the panel surfaces real activity instead of a
 * dead "(fresh install)" string on already-cloned repos.
 */
function recentCommits(cwd: string): string[] | undefined {
  try {
    const out = execSync('git log --pretty=format:%s -n 3', {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      timeout: 1500,
    });
    const lines = out
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => (l.length > 56 ? l.slice(0, 55) + '…' : l));
    return lines.length ? lines : undefined;
  } catch {
    return undefined;
  }
}

export async function runChat(opts: ChatOptions): Promise<void> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = path.resolve(__dirname, '..', '..', '..');

  const version = readPkgVersion(ROOT);
  const whatsNew = recentCommits(opts.workspace);

  const { waitUntilExit } = render(
    React.createElement(App, {
      version,
      workspace: opts.workspace,
      provider: opts.provider,
      model: opts.model,
      whatsNew,
    })
  );

  await waitUntilExit();
}
