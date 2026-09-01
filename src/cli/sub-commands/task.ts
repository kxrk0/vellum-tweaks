/**
 * task — legacy single-shot `vellum --task <prompt>` execution path.
 *
 * Behaviour preserved verbatim from the pre-refactor bin/vellum-cli.mjs:
 *   1. Resolve API key (env var, then ~/.vellum/cli/secrets.json)
 *   2. Build a stripped AgentDeps (no LSP, no MCP, no persistence)
 *   3. Wire stdin-free diff queue (auto-approve in agent mode, reject in ask)
 *   4. Wire child_process-backed terminal stub
 *   5. Stream AgentEvents to stdout (human-readable or JSON-lines)
 *   6. Exit 0 on `turn-end`, 1 on `error`
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import type { TaskOptions } from '../types';
import { envVarFor } from '../bridge/provider-catalog';
import { readSecret } from '../bridge/secret-store';

const WRITE_TOOLS = new Set([
  'write_to_file',
  'replace_in_file',
  'multi_edit_file',
  'create_directory',
  'delete_file',
  'delete_directory',
  'rename_file',
  'copy_file',
]);

function fatal(msg: string): never {
  process.stderr.write(`[vellum-cli] error: ${msg}\n`);
  process.exit(1);
}

export async function runTask(opts: TaskOptions): Promise<void> {
  if (!opts.task) fatal('--task is required');
  if (!opts.provider) fatal('--provider is required');
  if (!opts.model) fatal('--model is required');

  const provider = opts.provider;
  const modeId = opts.mode ?? 'ask';

  const envVar = envVarFor(provider);
  if (envVar === undefined) {
    fatal(
      `Unknown provider: ${provider}. Valid: anthropic openai google openrouter groq deepseek ollama`
    );
  }
  // readSecret, not process.env — this path read ONLY the environment, so a
  // key put on file by `vellum keys set` was written to somewhere `vellum
  // task` never looked. The eval harness drives this command.
  const apiKey = readSecret(provider);
  if (!apiKey) {
    fatal(`No key for ${provider}. Set ${envVar} in your shell, or run: vellum keys set ${provider} <key>`);
  }

  // Resolve src/main directory at runtime.
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const ROOT = path.resolve(__dirname, '..', '..', '..');
  function srcUrl(rel: string): string {
    return new URL('file:///' + path.join(ROOT, 'src', 'main', rel).replace(/\\/g, '/')).href;
  }

  const providerRegistry = await import(srcUrl('providers/registry.ts'));
  const providerInstance = providerRegistry.getProvider(provider);
  if (!providerInstance) fatal(`Provider '${provider}' not found in registry`);

  const agentMod = await import(srcUrl('agent/agent.ts'));
  const { Agent } = agentMod;

  const modesMod = await import(srcUrl('agent/modes.ts'));
  const { getMode } = modesMod;
  const mode = getMode(modeId);
  if (!mode) fatal(`Unknown mode: ${modeId}`);

  const toolRegistry = await import(srcUrl('tools/registry.ts'));
  const { toolsForMode } = toolRegistry;

  const wsMod = await import(srcUrl('workspace/service.ts'));
  const { WorkspaceService } = wsMod;

  // A root that does not exist is a run that answers from nothing: the model
  // was handed an empty workspace, listed it, and reported a number for a
  // function it never read. Refuse up front, with the path, so the caller
  // learns it passed the wrong one — a bash-style /tmp on Windows, say.
  if (!fs.existsSync(opts.workspace) || !fs.statSync(opts.workspace).isDirectory()) {
    fatal(`Workspace is not a directory: ${opts.workspace}`);
  }
  const workspace = new WorkspaceService();
  workspace.setRoot(opts.workspace);

  const allTools = toolsForMode(mode);
  const tools =
    modeId === 'ask'
      ? allTools.filter((t: { definition: { name: string } }) => !WRITE_TOOLS.has(t.definition.name))
      : allTools;

  const diffQueue = {
    request: (payload: { id?: string }) =>
      Promise.resolve({
        id: payload.id ?? 'stub',
        decision: modeId === 'ask' ? 'reject' : 'apply',
      }),
    resolve: () => {},
    pendingCount: () => 0,
  };

  const terminal = {
    run: async (
      command: string,
      cwd?: string,
      runOpts?: { timeoutMs?: number }
    ): Promise<{ id: string; code: number; output: string; timedOut?: boolean }> => {
      const runCwd = cwd ?? workspace.getRoot() ?? process.cwd();
      try {
        const output = execSync(command, {
          cwd: runCwd,
          timeout: runOpts?.timeoutMs ?? 30_000,
          encoding: 'utf8',
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        return { id: 'cli-exec', code: 0, output: String(output) };
      } catch (err) {
        const e = err as { stdout?: Buffer; stderr?: Buffer; status?: number; signal?: string };
        const output = String(e.stdout || '') + String(e.stderr || '');
        return {
          id: 'cli-exec',
          code: e.status ?? 1,
          output,
          timedOut: e.signal === 'SIGTERM',
        };
      }
    },
  };

  const agentDeps = {
    provider: providerInstance,
    apiKey,
    model: opts.model,
    mode,
    tools,
    workspace,
    mainWindow: null,
    diffQueue,
    terminal,
  };

  const agent = new Agent(agentDeps);

  let fullText = '';
  let errorMessage: string | null = null;
  const jsonMode = Boolean(opts.json);

  agent.on((event: { type: string; text?: string; name?: string; isError?: boolean; result?: string; message?: string }) => {
    if (jsonMode) {
      process.stdout.write(JSON.stringify(event) + '\n');
      return;
    }
    switch (event.type) {
      case 'text-delta':
        if (event.text) {
          process.stdout.write(event.text);
          fullText += event.text;
        }
        break;
      case 'thinking-delta':
        if (event.text) process.stderr.write('\x1b[2m' + event.text + '\x1b[0m');
        break;
      case 'tool-execute-start':
        process.stderr.write(`\n[tool: ${event.name}]\n`);
        break;
      case 'tool-execute-end':
        if (event.isError && event.result) {
          process.stderr.write(`[tool error: ${event.result.slice(0, 120)}]\n`);
        }
        break;
      case 'error':
        errorMessage = event.message ?? 'unknown';
        process.stderr.write(`\n[agent error] ${errorMessage}\n`);
        break;
    }
  });

  await new Promise<void>((resolve, reject) => {
    const off = agent.on((event: { type: string; final?: boolean }) => {
      // `turn-end` fires after EVERY loop iteration, not just the last one —
      // agent.ts emits it with `final: false` when the stop reason was
      // tool_use and runLoop is about to continue. Resolving on the first one
      // meant this command exited after the model's opening tool call, every
      // time: it read a file, the process called process.exit() mid-loop, and
      // whatever partial text existed got reported as the answer. The eval
      // harness drives this path, so nothing it measured was a finished run.
      //
      // The abrupt exit was also tearing the loop down under libuv, which
      // aborted with "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)"
      // instead of exiting 1.
      if (event.type === 'turn-end' && event.final === false) return;
      if (event.type === 'turn-end' || event.type === 'error' || event.type === 'aborted') {
        off();
        resolve();
      }
    });

    agent.sendMessage(opts.task).catch((err: Error) => {
      off();
      reject(err);
    });
  });

  if (!jsonMode && fullText && !fullText.endsWith('\n')) {
    process.stdout.write('\n');
  }

  // exitCode, not process.exit(). On the error path something under the
  // agent — the provider's HTTP client closing its socket, by the timing — is
  // still shutting down when the turn reports, and process.exit() tore libuv
  // down underneath it:
  //   Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), src\winsync.c
  // which aborted the process into exit 127 where the contract says 1. Every
  // failed run told whatever read the code (the eval harness does) the wrong
  // thing. Measured: deferring exit by a tick did nothing, awaiting the agent
  // did nothing, a 3s sleep removed it — so the handle is real and short-lived.
  // Letting the loop drain is the fix that does not guess at the duration: the
  // task path holds no long-lived handles, and both paths now settle in ~2s.
  process.exitCode = errorMessage ? 1 : 0;
}
