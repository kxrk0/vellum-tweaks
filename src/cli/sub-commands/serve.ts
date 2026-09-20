/**
 * serve — starts a standalone HTTP API server bound to 127.0.0.1.
 * Same routes as the Electron app's `ApiServer`.
 *
 * It runs an AGENT now. `chatDispatcher` was `() => null`, so
 * `POST /v1/chat/send` answered `503 chat dispatcher not ready` forever —
 * and that route is the whole of the remote-runner feature: `/remote <name>
 * <task>` posts to it, `/remote-peek` reads the newest chat back. The peek
 * half worked and had nothing to find. The agent it needed is the one
 * `vellum chat` already runs on.
 *
 * The server blocks until SIGINT/SIGTERM, then performs a graceful
 * `.stop()` so in-flight requests finish before the socket closes.
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getCliPersistence } from '../bridge/persistence';
import { resolveProviderModel } from '../bridge/secret-store';
import { serveBanner } from './serve-banner';
import { createServeAgent } from './serve-agent';
import type { ServeBridge } from './serve-agent';
import type { ServeOptions } from '../types';

export async function runServe(opts: ServeOptions): Promise<void> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const mainDir = path.resolve(__dirname, '..', '..', 'main');

  function urlFor(rel: string): string {
    return new URL(
      'file:///' + path.join(mainDir, rel).replace(/\\/g, '/')
    ).href;
  }

  const wsMod = await import(urlFor('workspace/service.ts'));
  const workspace = new wsMod.WorkspaceService();
  workspace.setRoot(opts.workspace);

  const gitMod = await import(urlFor('git/service.ts'));
  const git = new gitMod.GitService();

  // Persistence is optional — better-sqlite3 ships a prebuilt for the
  // Electron app's Node version, which may not match the host Node
  // running this CLI. Surface the error inline rather than crashing
  // the server.
  let persistence: ReturnType<typeof getCliPersistence> | null = null;
  try {
    persistence = getCliPersistence();
  } catch (err) {
    process.stderr.write(
      `(persistence unavailable: ${(err as Error).message.split('\n')[0]})\n`
    );
  }

  // The read-only tool routes. They were never wired here, so `GET /v1/tools`
  // and every `POST /v1/tools/:name` answered 503 on the one host that exists
  // to be reached over the network — while the workspace and git services
  // they need were built three lines above. No semantic backend is passed
  // because nothing in the CLI builds a vector store, and the runner leaves
  // `search_code` out of the advertised list rather than offering a tool that
  // can only refuse.
  const runnerMod = await import(urlFor('api-server/tool-runner.ts'));
  const toolRunner = runnerMod.buildHttpToolRunner(workspace, git, persistence);

  // The agent every `/remote <name> <task>` lands on. Built eagerly so the
  // banner can say whether this server can be given work at all, and built
  // from `createAgentBridge` — the same session `vellum chat` runs on, which
  // is what gives the turn a persisted chat for `/remote-peek` to read back.
  // A server with no key is still a legitimate read-only server, so a failure
  // here is reported rather than fatal.
  const resolved = resolveProviderModel(opts);
  const agent = await createServeAgent(
    {
      workspace: opts.workspace,
      ...(resolved ? { provider: resolved.provider, model: resolved.model } : {}),
      ...(opts.mode ? { mode: opts.mode } : {}),
    },
    async (o): Promise<ServeBridge> => {
      const bridgeMod = await import('../bridge/agent-bridge');
      return bridgeMod.createAgentBridge({
        // Reachable over a network, with nobody sitting at it.
        unattended: true,
        workspace: o.workspace,
        provider: o.provider,
        model: o.model,
        ...(o.mode ? { mode: o.mode } : {}),
      });
    }
  );

  const apiMod = await import(urlFor('api-server/server.ts'));
  const server = new apiMod.ApiServer({
    chatPersistence: persistence,
    workspace,
    git,
    // The CLI builds a real SpendManager over `~/.vellum/cli/llm-audit.jsonl`
    // — the same log this process is filling. Passing null made /v1/spend and
    // /v1/spend/series permanent 503s on the host that most wants them: a
    // runner spending your budget on a machine you are not sitting at.
    spend: agent.ok ? agent.spend : null,
    chatDispatcher: () => (agent.ok ? agent.dispatch : null),
    // Watching the turn, rather than polling for its last message.
    agentEvents: () => (agent.ok ? agent.subscribe : null),
    // Stopping it, which until now meant killing the process.
    abortTurn: () => (agent.ok ? agent.abort : null),
    toolRunner: () => toolRunner,
  });

  const status = await server.start(opts.port);
  process.stdout.write(serveBanner(status, opts.workspace, agent));

  let stopping = false;
  async function shutdown(): Promise<void> {
    if (stopping) return;
    stopping = true;
    process.stdout.write('\nshutting down…\n');
    try {
      await server.stop();
    } catch {
      /* best-effort */
    }
    // A running turn holds a provider stream open; the bridge knows how to
    // end it. Without this the process sat past `server.stop()` until the
    // stream's own deadline.
    if (agent.ok) {
      try {
        await agent.shutdown();
      } catch {
        /* best-effort */
      }
    }
    process.exit(0);
  }
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  // Keep the event loop alive without polling.
  await new Promise<void>(() => {});
}
