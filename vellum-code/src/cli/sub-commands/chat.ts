/**
 * chat — boots the interactive Ink TUI.
 *
 *   Phase 1: welcome card + prompt with no agent wiring (echo).
 *   Phase 2: real `Agent` instance, streaming text + tool cards,
 *            multi-turn over the agent's in-memory history.
 *   Phase 3+: diff approval, slashes, persistence resume, etc.
 *
 * When `--provider`/`--model` flags are absent or the API key env
 * var is missing, we still launch the TUI (so the user can see the
 * welcome card + tips) but show a yellow notice and treat submits
 * as no-ops with a config reminder.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { createElement } from 'react';
import { render } from 'ink';
import { App } from '../repl/App';
import { ErrorBoundary } from '../repl/ErrorBoundary';
import { createAgentBridge, type AgentBridge } from '../bridge/agent-bridge';
import { loadMcpHeadless } from '../bridge/mcp-loader';
import { loadPluginsHeadless } from '../bridge/plugin-loader';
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
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stderr.write(
      [
        'vellum chat requires an interactive terminal.',
        'For non-interactive runs use:',
        '  vellum task <prompt> --provider <id> --model <id>',
        '',
      ].join('\n')
    );
    process.exit(1);
  }

  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = path.resolve(__dirname, '..', '..', '..');

  const version = readPkgVersion(ROOT);
  const whatsNew = recentCommits(opts.workspace);

  // MCP + plugin counts feed into the welcome card. Both swallow
  // failures (no `.vellum/mcp.json`, no plugins dir) and just report
  // zeros — the headless loaders handle that.
  const [mcp, plugins] = await Promise.all([
    loadMcpHeadless(opts.workspace),
    loadPluginsHeadless(),
  ]);
  const subsystems = formatSubsystems(mcp, plugins);

  // Try to construct an agent bridge — if config is invalid (no
  // provider, missing key), we still render the welcome but surface
  // the reason as a config notice.
  let bridge: AgentBridge | undefined;
  let bridgeError: string | undefined;
  if (opts.provider && opts.model) {
    try {
      bridge = await createAgentBridge(opts);
    } catch (err) {
      bridgeError = err instanceof Error ? err.message : String(err);
    }
  } else {
    bridgeError =
      'No model configured. Pass --provider <id> --model <id> to enable chat.';
  }

  // Catch silent promise rejections (provider request glitches, malformed
  // tool results, etc.) so they reach the user instead of vanishing.
  function onUnhandled(err: unknown): void {
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    process.stderr.write(`\n[vellum] unhandled rejection: ${msg}\n`);
  }
  process.on('unhandledRejection', onUnhandled);
  process.on('uncaughtException', onUnhandled);

  const { waitUntilExit } = render(
    createElement(
      ErrorBoundary,
      null,
      createElement(App, {
        version,
        workspace: opts.workspace,
        provider: opts.provider,
        model: opts.model,
        whatsNew,
        subsystems,
        bridge,
        bridgeError,
      })
    )
  );

  // SIGTERM (terminal closed, container kill) — flush + exit.
  // SIGINT is handled by the App itself (double-press to confirm).
  const onSigterm = (): void => {
    bridge?.shutdown();
    process.exit(0);
  };
  process.on('SIGTERM', onSigterm);

  try {
    await waitUntilExit();
  } finally {
    process.off('SIGTERM', onSigterm);
    process.off('unhandledRejection', onUnhandled);
    process.off('uncaughtException', onUnhandled);
    bridge?.shutdown();
  }
}

interface McpSummary {
  serverCount: number;
  connectedCount: number;
  toolCount: number;
}
interface PluginSummary {
  total: number;
  enabled: number;
}

function formatSubsystems(mcp: McpSummary, plugins: PluginSummary): string | undefined {
  const parts: string[] = [];
  if (mcp.serverCount > 0) {
    parts.push(`MCP: ${mcp.connectedCount}/${mcp.serverCount} · ${mcp.toolCount} tools`);
  }
  if (plugins.total > 0) {
    parts.push(`plugins: ${plugins.enabled}/${plugins.total}`);
  }
  return parts.length ? parts.join('  ·  ') : undefined;
}
