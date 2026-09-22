import { afterEach, describe, it, expect, vi } from 'vitest';

/**
 * The resolver, so a test can see whether a hostname left this machine. The
 * real `lookup` is kept for every other case in this file — only the calls
 * are counted.
 */
const resolved: string[] = [];
vi.mock('node:dns/promises', async () => {
  const real = await vi.importActual<typeof import('node:dns/promises')>('node:dns/promises');
  return {
    ...real,
    lookup: (host: string, opts: unknown) => {
      resolved.push(host);
      return (real.lookup as unknown as (h: string, o: unknown) => Promise<unknown>)(host, opts);
    },
  };
});
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertAgentViewable } from './agent-view-guard';
import { BlockedUrlError } from './net-guard';
import type { WorkspaceService } from '../workspace/service';
import type { TerminalRunner } from '../tools/types';
import { installEgressGate } from '../privacy/egress-gate';
import type { PrivacyManager } from '../privacy/privacy-manager';

const ROOT = process.platform === 'win32' ? 'C:\\work\\project' : '/work/project';

/** A workspace whose only job here is the in-root containment check. */
function workspace(root: string | null = ROOT): WorkspaceService {
  return {
    getRoot: () => root,
    resolvePath: (p: string) => {
      const abs = path.resolve(root ?? '', p);
      const base = path.resolve(root ?? '');
      if (abs !== base && !abs.startsWith(base + path.sep)) {
        throw new Error(`path escapes workspace: ${p}`);
      }
      return abs;
    },
  } as unknown as WorkspaceService;
}

function terminal(devServers: string[]): TerminalRunner {
  return { getDevServers: () => devServers } as unknown as TerminalRunner;
}

describe('agent-view-guard / assertAgentViewable', () => {
  it('allows a file inside the workspace — the page the agent just wrote', async () => {
    const url = pathToFileURL(path.join(ROOT, 'index.html')).toString();
    await expect(assertAgentViewable(url, { workspace: workspace() })).resolves.toBeInstanceOf(URL);
  });

  // A browser renders pages. Chromium will also render `script.js` as a wall of
  // plain text, and a model reaching for the browser to READ source does just
  // that — a navigation and a screenshot for bytes read_file returns directly,
  // with the user's preview tab left showing a dump of their own source (user
  // screenshot 2026-09-14).
  it('refuses source inside the workspace and names the tool that reads it', async () => {
    const url = pathToFileURL(path.join(ROOT, 'script.js')).toString();
    await expect(assertAgentViewable(url, { workspace: workspace() })).rejects.toThrow(/read_file/);
    for (const name of ['style.css', 'notes.md', 'data.json', 'main.ts']) {
      const u = pathToFileURL(path.join(ROOT, name)).toString();
      await expect(assertAgentViewable(u, { workspace: workspace() })).rejects.toBeInstanceOf(
        BlockedUrlError
      );
    }
  });

  it('still renders what a browser is for', async () => {
    for (const name of ['index.html', 'page.htm', 'logo.svg', 'shot.png', 'manual.pdf']) {
      const u = pathToFileURL(path.join(ROOT, name)).toString();
      await expect(assertAgentViewable(u, { workspace: workspace() })).resolves.toBeInstanceOf(URL);
    }
  });

  it('a directory has no extension and still opens — a listing is a page', async () => {
    const u = pathToFileURL(path.join(ROOT, 'public')).toString();
    await expect(assertAgentViewable(u, { workspace: workspace() })).resolves.toBeInstanceOf(URL);
  });

  it('refuses a file outside the workspace', async () => {
    const outside = process.platform === 'win32' ? 'C:\\Windows\\win.ini' : '/etc/passwd';
    const url = pathToFileURL(outside).toString();
    await expect(
      assertAgentViewable(url, { workspace: workspace() })
    ).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('allows a loopback port a dev server was started on', async () => {
    const ctx = { workspace: workspace(), terminal: terminal(['http://localhost:5173']) };
    await expect(assertAgentViewable('http://127.0.0.1:5173/', ctx)).resolves.toBeInstanceOf(URL);
    await expect(assertAgentViewable('http://localhost:5173/x', ctx)).resolves.toBeInstanceOf(URL);
  });

  it('refuses a loopback port nothing was started on', async () => {
    const ctx = { workspace: workspace(), terminal: terminal(['http://localhost:5173']) };
    await expect(
      assertAgentViewable('http://127.0.0.1:9000/', ctx)
    ).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('refuses loopback entirely when no dev server has ever been seen', async () => {
    await expect(
      assertAgentViewable('http://localhost:8080/', { workspace: workspace(), terminal: terminal([]) })
    ).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('still refuses cloud metadata and private ranges', async () => {
    const ctx = { workspace: workspace(), terminal: terminal(['http://localhost:5173']) };
    await expect(
      assertAgentViewable('http://169.254.169.254/latest/meta-data/', ctx)
    ).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertAgentViewable('http://192.168.1.1/', ctx)).rejects.toBeInstanceOf(
      BlockedUrlError
    );
    await expect(assertAgentViewable('http://10.0.0.5/', ctx)).rejects.toBeInstanceOf(
      BlockedUrlError
    );
  });

  it('refuses a non-http, non-file scheme', async () => {
    await expect(
      assertAgentViewable('ftp://example.com/x', { workspace: workspace() })
    ).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('honours the workspace allowlist for a host the guard would refuse', async () => {
    const ctx = { workspace: workspace(), terminal: terminal([]) };
    await expect(
      assertAgentViewable('http://localhost:3000/', ctx, ['localhost:3000'])
    ).resolves.toBeInstanceOf(URL);
  });
});

import { loopbackRefusal } from './agent-view-guard';

/**
 * A refusal that sends the model back where it came from.
 *
 * Read out of this machine's archive, six seconds apart:
 *
 *   execute_command [start] python -m http.server 8000  → started, session a8c1…
 *   take_screenshot http://localhost:8000
 *     → "no dev server was started on port 8000 from this session.
 *        Start it with execute_command (background: "start"), then screenshot
 *        the URL it reports."
 *
 * It had. The sniffer missed Python's `http://[::]:8000/` banner (fixed in
 * `dev-server-parse.ts`), so the registry was empty — and the message then
 * told the model to do the one thing it had already done. It tried the other
 * spelling of the same address, got the same sentence, and abandoned the
 * served app for `file://`.
 *
 * So the refusal says what IS running. A port the harness does not know about
 * while a session is alive is a different problem from no server at all, and
 * the two have different next moves.
 */
describe('loopbackRefusal', () => {
  const session = (over = {}) => ({
    id: 'a8c1a88d-e30e-4a05-af8e-d8e413de3dbe',
    command: 'python -m http.server 8000',
    startedAt: 0,
    running: true,
    ...over,
  });

  it('names the servers it does know, so the model can pick one', () => {
    const msg = loopbackRefusal(8000, ['http://localhost:5173', 'http://localhost:4000'], []);
    expect(msg).toContain('5173');
    expect(msg).toContain('4000');
    expect(msg).toContain('8000');
  });

  it('points at a live session that has not printed a URL yet', () => {
    const msg = loopbackRefusal(8000, [], [session()]);
    expect(msg).toContain('a8c1a88d');
    expect(msg).toMatch(/background: "output"|background: 'output'/);
    // Not the sentence that sent it in a circle.
    expect(msg).not.toMatch(/Start it with execute_command/);
  });

  it('quotes the command that session is running, because that is the identifier a model recognises', () => {
    expect(loopbackRefusal(8000, [], [session()])).toContain('python -m http.server 8000');
  });

  it('ignores a session that has already exited', () => {
    const msg = loopbackRefusal(8000, [], [session({ running: false })]);
    expect(msg).toMatch(/Start it with execute_command/);
  });

  it('falls back to the original advice when nothing at all is running', () => {
    const msg = loopbackRefusal(8000, [], []);
    expect(msg).toContain('8000');
    expect(msg).toMatch(/Start it with execute_command/);
  });

  it('is one line of prose, not a table', () => {
    const msg = loopbackRefusal(8000, ['http://localhost:5173'], [session()]);
    expect(msg.split('\n').length).toBeLessThanOrEqual(2);
  });
});


/**
 * Local-only mode, and the browser the agent drives.
 *
 * `take_screenshot` opens a hidden `BrowserWindow`; `browser` drives the
 * rail's `<webview>`. Both are Chromium, so the egress gate's patches on
 * `globalThis.fetch` and node's `http`/`https` cannot see either — the same
 * blind spot `net.request` had. This guard was the one chokepoint both go
 * through, and it read the workspace's `allowedHosts` while never asking
 * whether the user had said nothing may leave the machine at all.
 *
 * The check sits ABOVE `assertPublicHttpUrl`, which resolves the hostname: a
 * DNS query is outbound traffic too, and it hands the name to the user's
 * resolver whether or not the page ever loads.
 *
 * What local-only must NOT break is the design loop, which is the reason this
 * guard was widened in the first place: a file the agent just wrote and a dev
 * server it just started are both on this machine.
 */
describe('assertAgentViewable under local-only', () => {
  afterEach(() => {
    installEgressGate({ shouldBlock: () => false } as unknown as PrivacyManager);
  });

  function blockAllRemote(): void {
    installEgressGate({
      shouldBlock: (h: string) => !['localhost', '127.0.0.1'].includes(h),
    } as unknown as PrivacyManager);
  }

  it('refuses a public host, and says which setting did it', async () => {
    blockAllRemote();
    await expect(
      assertAgentViewable('https://example.com/', { workspace: workspace() })
    ).rejects.toThrow(/local-only/i);
  });

  /**
   * The check sits ABOVE `assertPublicHttpUrl`, which resolves the hostname.
   * A DNS query is outbound traffic too: it hands the name to the user's
   * resolver whether or not the page ever loads, and in local-only mode that
   * is the one thing they asked not to happen. The refusal is identical
   * either way, so only the resolver can tell the two orders apart.
   */
  it('without handing the hostname to the resolver on the way', async () => {
    blockAllRemote();
    resolved.length = 0;
    await expect(
      assertAgentViewable('https://telemetry.example.net/', { workspace: workspace() })
    ).rejects.toThrow(/local-only/i);
    expect(resolved).toEqual([]);
  });

  it('still renders a file the agent just wrote', async () => {
    blockAllRemote();
    const url = pathToFileURL(path.join(ROOT, 'index.html')).toString();
    await expect(
      assertAgentViewable(url, { workspace: workspace() })
    ).resolves.toBeInstanceOf(URL);
  });

  it('still renders a dev server this session started', async () => {
    blockAllRemote();
    await expect(
      assertAgentViewable('http://localhost:5173/', {
        workspace: workspace(),
        terminal: terminal(['http://localhost:5173']),
      })
    ).resolves.toBeInstanceOf(URL);
  });

  /**
   * `isLoopbackHost` knows `::1`, `0.0.0.0` and the whole 127/8 block;
   * `PrivacyManager.shouldBlock` exempts only `localhost`, `127.0.0.1` and
   * `.local`. So the two disagree about the same machine, and a gate applied
   * to the loopback branch would refuse a dev server the session itself
   * started. The branch returns ABOVE the check for that reason, and this is
   * what says so — the first sweep left the mutant alive because every
   * loopback case here used a spelling both agree on.
   */
  it('and one on a loopback alias the privacy manager does not know', async () => {
    blockAllRemote();
    for (const addr of ['http://[::1]:5173/', 'http://0.0.0.0:5173/', 'http://127.0.0.2:5173/']) {
      await expect(
        assertAgentViewable(addr, {
          workspace: workspace(),
          terminal: terminal(['http://localhost:5173']),
        })
      ).resolves.toBeInstanceOf(URL);
    }
  });

  it('still renders a host the workspace committed to .vellum/env.yaml', async () => {
    blockAllRemote();
    await expect(
      assertAgentViewable('https://staging.example.org/', { workspace: workspace() }, [
        'staging.example.org',
      ])
    ).resolves.toBeInstanceOf(URL);
  });
});
