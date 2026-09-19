/**
 * serve — starts a standalone HTTP API server bound to 127.0.0.1.
 * Same routes as the Electron app's `ApiServer`; the CLI-flavoured
 * deps here keep chat dispatch + spend hooks null (those need a
 * persistent agent session — see Phase B+ for daemon mode).
 *
 * The server blocks until SIGINT/SIGTERM, then performs a graceful
 * `.stop()` so in-flight requests finish before the socket closes.
 */

import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { getCliPersistence } from '../bridge/persistence';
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

  const apiMod = await import(urlFor('api-server/server.ts'));
  const server = new apiMod.ApiServer({
    chatPersistence: persistence,
    workspace,
    git,
    spend: null,
    chatDispatcher: () => null,
    toolRunner: () => toolRunner,
  });

  const status = await server.start(opts.port);
  process.stdout.write(
    `vellum serve listening on http://127.0.0.1:${status.port}\n` +
      `  workspace: ${opts.workspace}\n` +
      `  press Ctrl+C to stop\n`
  );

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
    process.exit(0);
  }
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  // Keep the event loop alive without polling.
  await new Promise<void>(() => {});
}
