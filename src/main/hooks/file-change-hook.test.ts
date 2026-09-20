import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripComments } from '@shared/strip-comments';
import { announceForeignChanges } from './file-change-hook';

/**
 * `FileChanged`, the last hook event without a producer.
 *
 * CLAUDE.md has listed it as a DESIGN problem rather than plumbing for as
 * long as the list existed: "the file watcher fires on the AGENT's own
 * writes, so a naive producer would run a user's hook once per write during
 * a build". True, and the decision it needs was already made one file over.
 *
 * `FileStateTracker.contentDiffersFromLastRead` exists for exactly this, and
 * says so in its own doc: "The watcher fires on the agent's own writes too, a
 * debounce after `recordRead` cleared the flag, so a second write to a file
 * the agent itself had just written would be refused for a change nobody
 * made." After the agent writes, the tracker's snapshot IS the new bytes, so
 * disk == snapshot and the change is ours. After somebody else writes, they
 * differ. That is the whole rule, and it is a comparison rather than a guess.
 *
 * `FileStateWatcher` supplies the rest for free: it fires only for paths the
 * agent has actually READ, debounced at 150ms because an editor emits three
 * to five events per save, with dotfiles, `node_modules`, `.git`, `out` and
 * `release` excluded.
 */

function harness(opts?: { differs?: boolean; read?: () => Promise<string> }): {
  emit: (p: string) => void;
  fire: ReturnType<typeof vi.fn>;
  stop: () => void;
  settle: () => Promise<void>;
} {
  let listener: ((p: string) => void) | null = null;
  const watcher = {
    onChange(cb: (p: string) => void): () => void {
      listener = cb;
      return () => {
        listener = null;
      };
    },
  };
  const tracker = {
    contentDiffersFromLastRead: (): boolean => opts?.differs ?? true,
  };
  const fire = vi.fn(async () => null);
  const stop = announceForeignChanges({
    watcher,
    tracker,
    hooks: { fire },
    root: 'C:/work/beta',
    readFile: opts?.read ?? (async () => 'whatever is on disk now'),
  });
  return {
    emit: (p) => listener?.(p),
    fire,
    stop,
    settle: async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

describe('announceForeignChanges', () => {
  it('announces a change somebody else made', async () => {
    const h = harness({ differs: true });
    h.emit('C:/work/beta/src/app.ts');
    await h.settle();
    expect(h.fire).toHaveBeenCalledTimes(1);
    const [event, payload] = h.fire.mock.calls[0]!;
    expect(event).toBe('FileChanged');
    expect(payload).toMatchObject({ change: 'modified', path: 'C:/work/beta/src/app.ts' });
  });

  it('stays silent for the agent writing its own file', async () => {
    // The whole reason this event had no producer. After a write the
    // tracker's snapshot is the new bytes, so the disk agrees with it.
    const h = harness({ differs: false });
    h.emit('C:/work/beta/src/app.ts');
    await h.settle();
    expect(h.fire).not.toHaveBeenCalled();
  });

  it('names the path relative to the workspace, so a matcher can target it', async () => {
    // HookManager.matches regex-tests `payload.name`, so a hook scoped to a
    // folder or an extension is written the way a tool matcher is — and a
    // matcher of `src/` must not depend on where the repo is checked out.
    const h = harness({ differs: true });
    h.emit('C:/work/beta/src/app.ts');
    await h.settle();
    expect(h.fire.mock.calls[0]![1]).toMatchObject({ name: 'src/app.ts' });
  });

  it('reports a file that is gone as deleted', async () => {
    const h = harness({
      differs: false,
      read: async () => {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      },
    });
    h.emit('C:/work/beta/src/gone.ts');
    await h.settle();
    expect(h.fire).toHaveBeenCalledTimes(1);
    expect(h.fire.mock.calls[0]![1]).toMatchObject({ change: 'deleted' });
  });

  it('carries no file CONTENT', async () => {
    // The payload is serialised to the stdin of a user's shell command, and
    // a source file is the user's own code. The path is the fact; reading it
    // is the hook's business, not ours.
    const secret = 'const apiKey = "sk-do-not-ship-me"';
    const h = harness({ differs: true, read: async () => secret });
    h.emit('C:/work/beta/src/app.ts');
    await h.settle();
    expect(JSON.stringify(h.fire.mock.calls[0]![1])).not.toContain('sk-do-not-ship-me');
  });

  it('survives a hook that rejects', async () => {
    const h = harness({ differs: true });
    h.fire.mockRejectedValueOnce(new Error('the user automation blew up'));
    expect(() => h.emit('C:/work/beta/src/app.ts')).not.toThrow();
    await h.settle();
  });

  it('stops announcing once unsubscribed', async () => {
    const h = harness({ differs: true });
    h.stop();
    h.emit('C:/work/beta/src/app.ts');
    await h.settle();
    expect(h.fire).not.toHaveBeenCalled();
  });
});

/**
 * The one place the watcher is built.
 *
 * `announceForeignChanges` is pure given its deps, so passing says nothing
 * about whether anything subscribes — which is the whole failure this event
 * had. `ipc/chat.ts` constructs the only `FileStateWatcher` in the app and
 * already holds the `HookManager` as a parameter.
 */
describe('FileChanged is wired', () => {
  const chat = stripComments(
    readFileSync(join(process.cwd(), 'src', 'main', 'ipc', 'chat.ts'), 'utf-8')
  );

  it('chat.ts subscribes the hook manager to the file watcher', () => {
    expect(chat, 'ipc/chat.ts never calls announceForeignChanges').toContain(
      'announceForeignChanges({'
    );
  });

  it('subscribes BEFORE the watcher starts', () => {
    // `start()` is what opens chokidar. Subscribing after it is a race with
    // the first save, and the events it drops are the ones nobody sees.
    const sub = chat.indexOf('announceForeignChanges({');
    const start = chat.indexOf('fileStateWatcher.start(');
    expect(start, 'the watcher is never started').toBeGreaterThan(-1);
    expect(sub).toBeLessThan(start);
  });

  it('reads the workspace root per event rather than capturing it', () => {
    // The root moves — a chat switch rebinds it — and a captured one would
    // name paths relative to the folder the session opened in.
    expect(chat).toMatch(/get root\(\)/);
  });
});
