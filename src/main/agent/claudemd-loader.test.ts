import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { BrowserWindow } from 'electron';
import { ClaudeMdLoader } from './claudemd-loader';

/**
 * `InstructionsLoaded`, the hook event for the CLAUDE.md cascade.
 *
 * `HookEvent` declares it and `HooksTab` offers it, and nothing in any of the
 * three hosts fired it — so a user who picked it wrote an automation that
 * silently never ran. The cascade is a good thing to hang one on: it is what
 * the agent is told to obey, it is reloaded when the user edits it, and
 * `vellum init` scaffolds the file it reads.
 *
 * It fires from `load()`, which is the one place the cascade is ever scanned:
 * `watch()` calls it, the debounced watcher calls it after an edit, and both
 * CLI paths call it directly at boot. That makes the frequency low and
 * meaningful — a workspace bind, a workspace switch, an edit — and not the
 * per-write wall a naive `FileChanged` would be. The agent never calls it; it
 * reads `getCached()` each turn.
 */

const SECRET = 'do-not-put-my-instructions-on-a-shell-stdin';

function fakeWindow(): BrowserWindow {
  return { isDestroyed: () => true } as unknown as BrowserWindow;
}

let root = '';

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'vlm-claudemd-'));
  await fs.writeFile(path.join(root, 'CLAUDE.md'), `# Project rules\n\n${SECRET}\n`, 'utf-8');
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true }).catch(() => undefined);
});

describe('ClaudeMdLoader announces what it loaded', () => {
  it('fires InstructionsLoaded with the cascade it just cached', async () => {
    const fire = vi.fn(async () => null);
    const loader = new ClaudeMdLoader(fakeWindow());
    loader.setHooks({ fire });

    const loaded = await loader.load(root);

    expect(fire).toHaveBeenCalledTimes(1);
    const [event, payload] = fire.mock.calls[0]!;
    expect(event).toBe('InstructionsLoaded');
    expect(payload).toMatchObject({
      root,
      count: loaded.fragments.length,
      tokens: loaded.totalTokens,
    });
    expect(loaded.fragments.length).toBeGreaterThan(0);
    loader.dispose();
  });

  it('names every file it read, so a matcher can target one', () => {
    // HookManager.matches regex-tests `payload.name`, so a hook scoped to the
    // project's own file is written the way a tool matcher is.
    const fire = vi.fn(async () => null);
    const loader = new ClaudeMdLoader(fakeWindow());
    loader.setHooks({ fire });
    return loader.load(root).then(() => {
      const payload = fire.mock.calls[0]![1] as { name: string; files: string[] };
      expect(payload.files).toContain(path.join(root, 'CLAUDE.md'));
      expect(payload.name).toContain('CLAUDE.md');
      expect(payload.name.split(path.delimiter).length).toBe(payload.files.length);
      loader.dispose();
    });
  });

  it('says which sources answered', async () => {
    const fire = vi.fn(async () => null);
    const loader = new ClaudeMdLoader(fakeWindow());
    loader.setHooks({ fire });
    await loader.load(root);
    const payload = fire.mock.calls[0]![1] as { sources: string[] };
    expect(payload.sources).toContain('project');
    loader.dispose();
  });

  it('carries no instruction TEXT', async () => {
    // The payload is serialised to the stdin of a user's shell command. The
    // cascade holds a user's private instructions and can run to tens of
    // kilobytes, so paths and counts travel and bodies do not.
    const fire = vi.fn(async () => null);
    const loader = new ClaudeMdLoader(fakeWindow());
    loader.setHooks({ fire });
    await loader.load(root);
    expect(JSON.stringify(fire.mock.calls[0]![1])).not.toContain(SECRET);
    loader.dispose();
  });

  it('loads exactly as before with no hooks attached', async () => {
    const loader = new ClaudeMdLoader(fakeWindow());
    const loaded = await loader.load(root);
    expect(loaded.fragments.some((f) => f.body.includes(SECRET))).toBe(true);
    loader.dispose();
  });

  it('survives a hook that rejects', async () => {
    const fire = vi.fn(async () => {
      throw new Error('the user automation blew up');
    });
    const loader = new ClaudeMdLoader(fakeWindow());
    loader.setHooks({ fire });
    const loaded = await loader.load(root);
    expect(loaded.fragments.length).toBeGreaterThan(0);
    loader.dispose();
  });

  it('announces again when the cascade is re-read', async () => {
    // A workspace switch and an edit both come back through load(), which is
    // the point of firing there rather than at a call site.
    const fire = vi.fn(async () => null);
    const loader = new ClaudeMdLoader(fakeWindow());
    loader.setHooks({ fire });
    await loader.load(root);
    await fs.writeFile(path.join(root, 'CLAUDE.md'), '# Changed\n', 'utf-8');
    await loader.load(root);
    expect(fire).toHaveBeenCalledTimes(2);
    loader.dispose();
  });
});
