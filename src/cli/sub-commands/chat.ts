/**
 * chat — boots the interactive Ink TUI.
 *
 *   Phase 1: welcome card + prompt with no agent wiring (echo).
 *   Phase 2: real `Agent` instance, streaming text + tool cards.
 *   Phase 7: setup wizard when no provider/model/key is on the
 *            command line and no saved secret resolves either.
 *
 * Bridge boot precedence:
 *   1. `--provider <id> --model <id>` flags + a key (env OR
 *      `~/.vellum/cli/secrets.json`) → build immediately
 *   2. No CLI provider but a saved-secret provider is usable → use
 *      its first suggested model
 *   3. Otherwise → render the SetupWizard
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
import { probeInstructions } from '../bridge/instructions-probe';
import { loadMcpHeadless } from '../bridge/mcp-loader';
import { loadPluginsHeadless } from '../bridge/plugin-loader';
import { listKeyStatus, resolveProviderModel } from '../bridge/secret-store';
import { getProviderInfo } from '../bridge/provider-catalog';
import type { ChatOptions } from '../types';

function readPkgVersion(rootDir: string): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function relativeTime(ts: number): string {
  const diff = Date.now() - ts;
  const min = Math.round(diff / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.round(hr / 24);
  return `${d}d ago`;
}

/**
 * What the instruction cascade actually is, not what is next to the cwd.
 *
 * This was a `statSync` on two names in the workspace root, printed as
 * `loaded: CLAUDE.md (48KB)` — which sees neither the user's global file, nor
 * any ancestor directory, nor a local override, nor anything an `@include`
 * pulled in, and reports kilobytes for something paid in TOKENS. It was named
 * as a guess when the CLI got its real loader on 2026-09-19 and never
 * replaced.
 *
 * The number is what makes the line worth printing: every fragment rides in
 * the cacheable half of the system prompt on EVERY request, and in this
 * repository that is about 42,000 tokens against a shipped prompt floor of
 * some 7,600.
 */
async function describeAgentDocs(cwd: string): Promise<string> {
  const summary = await probeInstructions(cwd);
  if (summary.failure || summary.files.length === 0) return '';
  const n = summary.files.length;
  return `instructions: ${n} file${n === 1 ? '' : 's'} · ~${summary.totalTokens.toLocaleString('en-US')} tokens/request`;
}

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
  // Prefer recent chat sessions for the "What's new" column when
  // persistence resolves; fall back to git log subjects on a clean
  // / unconfigured workspace.
  let whatsNew = recentCommits(opts.workspace);
  try {
    const { getCliPersistence, workspaceIdFor } = await import('../bridge/persistence');
    const persistence = getCliPersistence();
    const sessions = persistence.listChats(workspaceIdFor(opts.workspace), 3);
    if (sessions.length > 0) {
      whatsNew = sessions.map((s) => {
        const when = relativeTime(s.updated);
        return `${s.title.slice(0, 32)} · ${s.messageCount} msg · ${when}`;
      });
    }
  } catch {
    /* persistence unavailable — git fallback stays */
  }

  const [mcp, plugins] = await Promise.all([
    loadMcpHeadless(opts.workspace),
    loadPluginsHeadless(),
  ]);
  // Append CLAUDE.md / AGENTS.md detection to the subsystems blurb.
  const agentDocs = await describeAgentDocs(opts.workspace);
  const subsystemsBase = formatSubsystems(mcp, plugins);
  const subsystems = [subsystemsBase, agentDocs].filter(Boolean).join('  ·  ') || undefined;

  // ── Bridge factory — used by the SetupWizard on completion ──
  const bridgeFactory = (cfg: ChatOptions): Promise<AgentBridge> => createAgentBridge(cfg);

  // ── Initial bridge attempt ──────────────────────────────────
  let bridge: AgentBridge | undefined;
  let bridgeError: string | undefined;
  const auto = resolveProviderModel(opts);
  if (auto) {
    try {
      bridge = await bridgeFactory({
        ...opts,
        provider: auto.provider,
        model: auto.model,
      });
    } catch (err) {
      bridgeError = err instanceof Error ? err.message : String(err);
    }
  } else {
    const known = listKeyStatus().filter((s) => s.source === 'env' || s.source === 'file');
    bridgeError = known.length
      ? `Found keys for ${known.map((s) => s.provider).join(', ')} but no model picked yet.`
      : undefined;
  }

  // ── Color disable detection ──
  if (opts.noColor) {
    // already wired in index.ts via disableColor()
  }

  // Resolve provider/model labels to show in the welcome card.
  const displayProvider = bridge?.provider ?? auto?.provider ?? opts.provider;
  const displayModel = bridge?.model ?? auto?.model ?? opts.model;
  void displayProvider;
  void displayModel;
  void getProviderInfo;

  function onUnhandled(err: unknown): void {
    const msg = err instanceof Error ? err.stack ?? err.message : String(err);
    process.stderr.write(`\n[vellum] unhandled rejection: ${msg}\n`);
    // Crash dump for post-mortem inspection.
    try {
      const dir = path.join(__dirname, '..', '..', '..', '..', '..', '.vellum', 'cli', 'crashes');
      const home = path.join(
        process.env['HOME'] ?? process.env['USERPROFILE'] ?? '.',
        '.vellum',
        'cli',
        'crashes'
      );
      fs.mkdirSync(home, { recursive: true });
      const file = path.join(
        home,
        `${new Date().toISOString().replace(/[:.]/g, '-')}.json`
      );
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            ts: Date.now(),
            cwd: process.cwd(),
            platform: process.platform,
            node: process.version,
            message: err instanceof Error ? err.message : String(err),
            stack: err instanceof Error ? err.stack : null,
            agentConfig: bridge
              ? { provider: bridge.provider, model: bridge.model, mode: bridge.modeId, chatId: bridge.chatId }
              : null,
          },
          null,
          2
        ),
        'utf8'
      );
      void dir;
    } catch {
      /* crash report itself failed — give up silently */
    }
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
        provider: bridge?.provider ?? opts.provider,
        model: bridge?.model ?? opts.model,
        whatsNew,
        subsystems,
        bridge,
        bridgeError,
        bridgeFactory,
      })
    )
  );

  const onSigterm = (): void => {
    // Exit only once the shells are back: `process.exit` would otherwise cut
    // the tree-kill off mid-spawn and orphan whatever the agent started.
    void (async () => {
      try {
        await bridge?.shutdown();
      } finally {
        process.exit(0);
      }
    })();
  };
  process.on('SIGTERM', onSigterm);

  try {
    await waitUntilExit();
  } finally {
    process.off('SIGTERM', onSigterm);
    process.off('unhandledRejection', onUnhandled);
    process.off('uncaughtException', onUnhandled);
    await bridge?.shutdown();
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
