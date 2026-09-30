import { ipcMain } from 'electron';
import type { BrowserWindow } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type {
  BackgroundTaskSummary,
  HistoryTurn,
  RemoteFleet,
  RemoteOutcome,
  RemoteRunner,
  RemoteTaskRequest,
  RunnerProbe,
  RunnerSentinelCall,
  SentinelView,
} from '@shared/types';
import { SseFrames, RemoteTurn } from './remote-events';
import { normalizeRunnerUrl } from './remote-url';
import {
  RUNNER_DISPATCH_TIMEOUT_MS,
  RUNNER_PR_TIMEOUT_MS,
  RUNNER_TIMEOUT_MS,
  fleetOf,
  newlyFinished,
  newlyProposed,
  probeRunner,
  runnerBranchName,
  runnerBundle,
  runnerScratchRef,
  runnerCall,
  type RunnerTarget,
} from './remote-client';
import type { SecretStore } from '../secrets';
import { loadAppSettingsSync, saveAppSettings } from '../settings/app-settings';
import { logger } from '../core/logger';
import { notifyUser } from '../core/notify';
import { importBranchBundle } from '../git/branch-bundle';
import { applyToTree } from '../background/apply-to-tree';
import { filesArg } from './background';

/**
 * Remote runners — dispatch a prompt to another machine's `vellum serve`.
 *
 * The API server binds loopback-only by design (DNS-rebind defense), so a
 * "remote" runner is reached through the user's own SSH tunnel
 * (`ssh -L 3839:127.0.0.1:3839 host`) and configured here as a plain
 * 127.0.0.1 URL + that server's bearer token. The token is stored in the
 * DPAPI-backed SecretStore, never in app-settings JSON. Requests go through
 * `remote-client.ts`, which words every failure once.
 */

const TOKEN_KEY_PREFIX = 'remote-runner:';
/** How long a watch will follow a turn before reporting what it has.
 *  A remote turn is a whole agent run, so this is minutes, not the
 *  fifteen seconds a dispatch gets. */
const WATCH_TIMEOUT_MS = 10 * 60_000;

function runners(): RemoteRunner[] {
  return loadAppSettingsSync().remoteRunners ?? [];
}

function taskPath(id: unknown, action: string): string {
  if (typeof id !== 'string' || !id) throw new Error('A remote task action needs the task id.');
  return `/v1/tasks/${encodeURIComponent(id)}/${action}`;
}

export function registerRemoteHandlers(
  secrets: SecretStore,
  getWindow: () => BrowserWindow | null,
  /** This project's `origin` URL, or null — what a runner is compared with. */
  localOrigin: () => Promise<string | null>,
  /** The open repository — where a runner task's branch is brought. */
  workspaceRoot: () => string | null
): { targetOf: (name: unknown) => Promise<RunnerTarget> } {
  // Each task's status at the last look, so a finish between two looks is news.
  const seenStatus = new Map<string, string>();
  // Each runner's waiting sentinel proposals at the last read, so a new one is news.
  const seenProposals = new Map<string, Set<string>>();
  const targetOf = async (name: unknown): Promise<RunnerTarget> => {
    const n = typeof name === 'string' ? name : '';
    const runner = runners().find((r) => r.name === n);
    if (!runner) throw new Error(`No remote runner named "${n}".`);
    const token = await secrets.getKey(`${TOKEN_KEY_PREFIX}${n}`);
    if (!token) throw new Error(`No stored token for runner "${n}" — re-save it.`);
    return { runner, token };
  };

  ipcMain.handle(IPC.Remote.List, (): RemoteRunner[] => runners());

  ipcMain.handle(
    IPC.Remote.Probe,
    async (_e, payload: { name?: unknown; url?: unknown; token?: unknown }): Promise<RunnerProbe> => {
      const name = typeof payload?.name === 'string' && payload.name.trim() ? payload.name.trim() : 'runner';
      const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
      if (!token) throw new Error('Runner token is required.');
      const url = normalizeRunnerUrl(typeof payload?.url === 'string' ? payload.url : '');
      return probeRunner({ runner: { name, url }, token }, await localOrigin().catch(() => null));
    }
  );

  ipcMain.handle(
    IPC.Remote.Save,
    async (_e, payload: { name?: unknown; url?: unknown; token?: unknown }) => {
      const name = typeof payload?.name === 'string' ? payload.name.trim() : '';
      const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
      if (!name || !/^[\w][\w-]{0,31}$/.test(name)) {
        throw new Error('Runner name must be 1–32 word characters or dashes.');
      }
      // Scheme-only was not enough: `https://alice:s3cr3t@host/` passed it and
      // landed in app-settings.json, the plaintext file this module's header
      // says the token deliberately stays out of. See `remote-url.ts`.
      const url = normalizeRunnerUrl(typeof payload?.url === 'string' ? payload.url : '');
      if (!token) throw new Error('Runner token is required.');

      const next = runners().filter((r) => r.name !== name);
      next.push({ name, url });
      saveAppSettings({ remoteRunners: next });
      await secrets.setKey(`${TOKEN_KEY_PREFIX}${name}`, token);
    },
  );

  ipcMain.handle(IPC.Remote.Delete, async (_e, name: unknown) => {
    const n = typeof name === 'string' ? name : '';
    saveAppSettings({ remoteRunners: runners().filter((r) => r.name !== n) });
    await secrets.deleteKey(`${TOKEN_KEY_PREFIX}${n}`);
  });

  ipcMain.handle(
    IPC.Remote.Run,
    async (_e, name: unknown, prompt: unknown): Promise<{ queued: boolean }> => {
      const p = typeof prompt === 'string' ? prompt.trim() : '';
      const target = await targetOf(name);
      if (!p) throw new Error('Remote run needs a prompt.');
      await runnerCall(target, '/v1/chat/send', { method: 'POST', body: { message: p } });
      return { queued: true };
    },
  );

  ipcMain.handle(
    IPC.Remote.Peek,
    async (
      _e,
      name: unknown,
    ): Promise<{ title: string; updated: number; messageCount: number; lastAssistant: string | null }> => {
      const target = await targetOf(name);
      const { chats } = await runnerCall<{ chats: Array<{ id: string; title?: string; updated?: number }> }>(
        target,
        '/v1/chats'
      );
      if (!Array.isArray(chats) || chats.length === 0) {
        throw new Error('Runner has no chats yet.');
      }
      const newest = [...chats].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))[0]!;
      const detail = await runnerCall<{ messageCount?: number; lastAssistant?: string | null }>(
        target,
        `/v1/chats/${encodeURIComponent(newest.id)}`
      );
      return {
        title: newest.title ?? newest.id.slice(0, 8),
        updated: newest.updated ?? 0,
        messageCount: detail.messageCount ?? 0,
        // Older remote versions don't send lastAssistant — degrade to null.
        lastAssistant: typeof detail.lastAssistant === 'string' ? detail.lastAssistant : null,
      };
    },
  );

  /**
   * Stop whatever the runner is doing.
   *
   * A turn could be dispatched and watched and not stopped, so a runner
   * given the wrong work ran to the agent's sixty-minute wall clock on the
   * user's own provider budget. `aborted: false` means nothing was running,
   * which is an answer rather than an error.
   */
  ipcMain.handle(
    IPC.Remote.Abort,
    async (_e, name: unknown): Promise<{ aborted: boolean }> => {
      const body = await runnerCall<{ aborted?: unknown }>(await targetOf(name), '/v1/chat/abort', {
        method: 'POST',
      });
      return { aborted: body.aborted === true };
    },
  );

  /**
   * Dispatch and WATCH, rather than dispatch and ask again.
   *
   * The subscription is opened BEFORE the POST. SSE has no replay, so a
   * watcher that connects afterwards misses whatever already happened — and
   * on a fast turn that can be the whole thing.
   *
   * The stream is read to the end of the turn or to `WATCH_TIMEOUT_MS`,
   * whichever comes first, and either way the caller gets what arrived. A
   * watch that times out is not an error: it is a turn still running, and
   * `done: false` says exactly that.
   */
  ipcMain.handle(
    IPC.Remote.Watch,
    async (_e, name: unknown, prompt: unknown): Promise<RemoteOutcome> => {
      const p = typeof prompt === 'string' ? prompt.trim() : '';
      const target = await targetOf(name);
      const { runner, token } = target;
      if (!p) throw new Error('Remote run needs a prompt.');

      const headers = { authorization: `Bearer ${token}` };
      const stop = new AbortController();
      const deadline = setTimeout(() => stop.abort(), WATCH_TIMEOUT_MS);

      let stream: Response;
      try {
        stream = await fetch(`${runner.url}/v1/events`, { headers, signal: stop.signal });
      } catch (err) {
        clearTimeout(deadline);
        logger.warn('[remote] could not open the event stream:', err);
        throw new Error(
          `Could not reach ${runner.url} — is the tunnel up and \`vellum serve\` running?`
        );
      }
      if (stream.status === 503) {
        clearTimeout(deadline);
        throw new Error(`Runner "${runner.name}" has no agent to watch — it is serving read routes only.`);
      }
      if (!stream.ok || !stream.body) {
        clearTimeout(deadline);
        throw new Error(`Runner responded ${stream.status} to the event stream.`);
      }

      try {
        await runnerCall(target, '/v1/chat/send', {
          method: 'POST',
          body: { message: p },
          timeoutMs: RUNNER_TIMEOUT_MS,
        });

        const frames = new SseFrames();
        const turn = new RemoteTurn();
        const reader = stream.body.getReader();
        const decode = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          turn.take(...frames.push(decode.decode(value, { stream: true })));
          if (turn.outcome().done) break;
        }
        return turn.outcome();
      } finally {
        clearTimeout(deadline);
        stop.abort();
      }
    },
  );

  /**
   * The remote fleet: worktree tasks that run on a runner's machine, so the
   * work goes on while this one is shut. Every runner is asked at once and
   * one that is down reports its failure beside the others' tasks.
   */
  ipcMain.handle(IPC.Remote.Fleets, async (): Promise<RemoteFleet[]> => {
    const fleets = await Promise.all(
      runners().map(async (runner) => {
        try {
          return await fleetOf(await targetOf(runner.name));
        } catch (err) {
          return fleetOf({ runner, failure: err instanceof Error ? err.message : String(err) });
        }
      })
    );
    for (const { runner, task } of newlyFinished(seenStatus, fleets)) {
      notifyUser(
        getWindow(),
        task.status === 'failed' ? `Task failed on ${runner}` : `Task finished on ${runner}`,
        task.prompt,
        { kind: 'remote-task', runner, taskId: task.id }
      );
    }
    return fleets;
  });

  ipcMain.handle(
    IPC.Remote.SendTask,
    async (_e, name: unknown, request: RemoteTaskRequest): Promise<BackgroundTaskSummary> => {
      const target = await targetOf(name);
      if (typeof request?.prompt !== 'string' || !request.prompt.trim()) {
        throw new Error('A remote task needs a brief.');
      }
      const { task } = await runnerCall<{ task: BackgroundTaskSummary }>(target, '/v1/tasks', {
        method: 'POST',
        body: request,
        timeoutMs: RUNNER_DISPATCH_TIMEOUT_MS,
      });
      return task;
    },
  );

  ipcMain.handle(
    IPC.Remote.TaskDiff,
    async (_e, name: unknown, id: unknown): Promise<{ branch: string; shortstat: string; diff: string }> =>
      runnerCall(await targetOf(name), taskPath(id, 'diff'))
  );

  ipcMain.handle(
    IPC.Remote.TaskAbort,
    async (_e, name: unknown, id: unknown): Promise<{ aborted: boolean }> => {
      const body = await runnerCall<{ aborted?: unknown }>(await targetOf(name), taskPath(id, 'abort'), {
        method: 'POST',
      });
      return { aborted: body.aborted === true };
    }
  );

  ipcMain.handle(IPC.Remote.TaskOpenPr, async (_e, name: unknown, id: unknown): Promise<string> => {
    const { url } = await runnerCall<{ url: string }>(await targetOf(name), taskPath(id, 'pr'), {
      method: 'POST',
      timeoutMs: RUNNER_PR_TIMEOUT_MS,
    });
    return url;
  });

  ipcMain.handle(IPC.Remote.TaskTranscript, async (_e, name: unknown, chatId: unknown): Promise<HistoryTurn[]> => {
    if (typeof chatId !== 'string' || !chatId) throw new Error('A remote transcript needs the task\'s chat id.');
    const { turns } = await runnerCall<{ turns: HistoryTurn[] }>(
      await targetOf(name),
      `/v1/chats/${encodeURIComponent(chatId)}/turns`
    );
    return Array.isArray(turns) ? turns : [];
  });

  ipcMain.handle(IPC.Remote.TaskDiscard, async (_e, name: unknown, id: unknown): Promise<void> => {
    await runnerCall(await targetOf(name), taskPath(id, 'discard'), { method: 'POST' });
  });

  ipcMain.handle(
    IPC.Remote.TaskBring,
    async (_e, name: unknown, id: unknown): Promise<{ branch: string; commits: number }> => {
      const root = workspaceRoot();
      if (!root) throw new Error('Open the repository the task worked on first — its branch is brought into that folder.');
      const target = await targetOf(name);
      const { branch, bytes } = await runnerBundle(target, taskPath(id, 'bundle'));
      const local = runnerBranchName(target.runner.name, branch);
      const { commits } = await importBranchBundle(root, bytes, `refs/heads/${branch}`, `refs/heads/${local}`);
      return { branch: local, commits };
    }
  );

  ipcMain.handle(IPC.Remote.TaskTell, async (_e, name: unknown, id: unknown, text: unknown): Promise<void> => {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Write what the task should know.');
    await runnerCall(await targetOf(name), taskPath(id, 'tell'), { method: 'POST', body: { text } });
  });

  ipcMain.handle(IPC.Remote.TaskRetry, async (_e, name: unknown, id: unknown): Promise<BackgroundTaskSummary> => {
    const { task } = await runnerCall<{ task: BackgroundTaskSummary }>(await targetOf(name), taskPath(id, 'retry'), {
      method: 'POST',
      timeoutMs: RUNNER_DISPATCH_TIMEOUT_MS,
    });
    return task;
  });

  ipcMain.handle(IPC.Remote.Tidy, async (_e, name: unknown): Promise<{ removed: number; kept: number }> =>
    runnerCall(await targetOf(name), '/v1/tasks/tidy', { method: 'POST', timeoutMs: RUNNER_PR_TIMEOUT_MS })
  );

  ipcMain.handle(IPC.Remote.SentinelGet, async (_e, name: unknown): Promise<SentinelView> => {
    const target = await targetOf(name);
    const view = await runnerCall<SentinelView>(target, '/v1/sentinel');
    // What it found at night, said while the user is elsewhere (only when unfocused).
    const fresh = newlyProposed(seenProposals, target.runner.name, view);
    if (fresh.length) {
      notifyUser(
        getWindow(),
        fresh.length === 1 ? `The sentinel on ${target.runner.name} has a proposal` : `The sentinel on ${target.runner.name} has ${fresh.length} proposals`,
        fresh[0]!.title,
        { kind: 'remote-sentinel', runner: target.runner.name }
      );
    }
    return view;
  });

  ipcMain.handle(IPC.Remote.SentinelCall, async (_e, name: unknown, call: unknown): Promise<SentinelView> => {
    const target = await targetOf(name);
    const c = (call ?? {}) as Partial<RunnerSentinelCall> & Record<string, unknown>;
    switch (c.action) {
      case 'save':
        return runnerCall<SentinelView>(target, '/v1/sentinel', { method: 'POST', body: c.config ?? {} });
      case 'patrol':
        // A patrol is a model request after git and gh have answered.
        return runnerCall<SentinelView>(target, '/v1/sentinel/patrol', { method: 'POST', timeoutMs: RUNNER_PR_TIMEOUT_MS });
      case 'unmute':
        return runnerCall<SentinelView>(target, '/v1/sentinel/unmute', { method: 'POST', body: { source: c.source } });
      case 'start':
      case 'dismiss': {
        if (typeof c.id !== 'string' || !c.id) throw new Error(`${c.action} needs the proposal id.`);
        const at = `/v1/sentinel/proposals/${encodeURIComponent(c.id)}/${c.action}`;
        return c.action === 'start'
          ? runnerCall<SentinelView>(target, at, { method: 'POST', body: c.edit ?? {}, timeoutMs: RUNNER_DISPATCH_TIMEOUT_MS })
          : runnerCall<SentinelView>(target, at, { method: 'POST', body: { reason: c.reason } });
      }
      default:
        throw new Error('A runner sentinel call is save, patrol, start, dismiss or unmute.');
    }
  });

  ipcMain.handle(IPC.Remote.TaskApply, async (_e, name: unknown, id: unknown, only?: unknown): Promise<{ files: number }> => {
    const files = filesArg(only);
    const root = workspaceRoot();
    if (!root) throw new Error('Open the repository the task worked on first — its changes are written into that folder.');
    const target = await targetOf(name);
    const { branch, bytes } = await runnerBundle(target, taskPath(id, 'bundle'));
    const scratch = runnerScratchRef(target.runner.name, branch);
    await importBranchBundle(root, bytes, `refs/heads/${branch}`, scratch, { force: true });
    return { files: (await applyToTree(root, scratch, files)).files };
  });

  return { targetOf };
}
