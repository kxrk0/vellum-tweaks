import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertAgentViewable } from './agent-view-guard';
import { BlockedUrlError } from './net-guard';
import type { WorkspaceService } from '../workspace/service';
import type { TerminalRunner } from '../tools/types';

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
