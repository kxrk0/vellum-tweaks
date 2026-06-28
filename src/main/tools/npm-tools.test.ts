import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { npmInstallTool, npmSearchTool, npmUninstallTool } from './npm-tools';
import type { ToolContext } from './types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let tmpDir: string;

const BASE_PKG = JSON.stringify(
  {
    name: 'my-app',
    version: '1.0.0',
    dependencies: { lodash: '^4.0.0' },
    devDependencies: { typescript: '^5.0.0' }
  },
  null,
  2
);

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    workspace: {
      getRoot: () => tmpDir
    } as unknown as ToolContext['workspace'],
    signal: new AbortController().signal,
    mainWindow: null,
    requestDiffApproval: vi.fn().mockResolvedValue({ id: 'd', decision: 'accept' }),
    terminal: {
      run: vi.fn().mockResolvedValue({ id: 't', code: 0, output: 'ok' })
    },
    ...overrides
  } as unknown as ToolContext;
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vellum-npm-test-'));
  await fs.writeFile(path.join(tmpDir, 'package.json'), BASE_PKG, 'utf-8');
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// npmInstallTool
// ---------------------------------------------------------------------------

describe('npmInstallTool', () => {
  it('rejects with isError:true when packages array is empty', async () => {
    const ctx = makeCtx();
    const result = await npmInstallTool.execute({ packages: [] }, ctx);
    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/no packages/i);
  });

  it('adds to dependencies and calls requestDiffApproval with kind:overwrite', async () => {
    const ctx = makeCtx();
    const result = await npmInstallTool.execute({ packages: ['axios'], dev: false }, ctx);

    expect(ctx.requestDiffApproval).toHaveBeenCalledOnce();
    const call = (ctx.requestDiffApproval as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.kind).toBe('overwrite');

    // Proposed JSON must include the new package under dependencies
    const proposed = JSON.parse(call.proposed);
    expect(proposed.dependencies).toHaveProperty('axios');
    // devDependencies untouched
    expect(proposed.devDependencies).toHaveProperty('typescript');

    // terminal.run must be called with plain npm install (no --save-dev)
    expect(ctx.terminal.run).toHaveBeenCalledWith(
      'npm install axios',
      tmpDir,
      expect.objectContaining({ timeoutMs: 10 * 60 * 1000 })
    );

    expect(result.isError).toBeUndefined();
  });

  it('adds to devDependencies and uses --save-dev in command when dev:true', async () => {
    const ctx = makeCtx();
    await npmInstallTool.execute({ packages: ['vitest'], dev: true }, ctx);

    const call = (ctx.requestDiffApproval as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const proposed = JSON.parse(call.proposed);
    expect(proposed.devDependencies).toHaveProperty('vitest');
    // Must NOT also appear in regular dependencies
    expect(proposed.dependencies ?? {}).not.toHaveProperty('vitest');

    expect(ctx.terminal.run).toHaveBeenCalledWith(
      'npm install --save-dev vitest',
      tmpDir,
      expect.anything()
    );
  });

  it('returns isError:true and skips terminal.run when user rejects', async () => {
    const ctx = makeCtx({
      requestDiffApproval: vi.fn().mockResolvedValue({ id: 'd', decision: 'reject' })
    });

    const result = await npmInstallTool.execute({ packages: ['react'] }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/user rejected the npm install/i);
    expect(ctx.terminal.run).not.toHaveBeenCalled();
  });

  it('returns isError:true with timeout message when terminal.run times out', async () => {
    const ctx = makeCtx({
      terminal: {
        run: vi.fn().mockResolvedValue({ id: 't', code: null, output: '', timedOut: true })
      }
    });

    const result = await npmInstallTool.execute({ packages: ['heavy-pkg'] }, ctx);

    expect(result.isError).toBe(true);
    expect(result.content).toMatch(/npm install timed out after 10 minutes/i);
  });
});

// ---------------------------------------------------------------------------
// npmUninstallTool
// ---------------------------------------------------------------------------

describe('npmUninstallTool', () => {
  it('removes packages from both dependencies and devDependencies in proposed json', async () => {
    const ctx = makeCtx();
    // lodash is in dependencies, typescript is in devDependencies
    const result = await npmUninstallTool.execute(
      { packages: ['lodash', 'typescript'] },
      ctx
    );

    expect(ctx.requestDiffApproval).toHaveBeenCalledOnce();
    const call = (ctx.requestDiffApproval as ReturnType<typeof vi.fn>).mock.calls[0][0];
    const proposed = JSON.parse(call.proposed);

    // Both removed
    expect(proposed.dependencies ?? {}).not.toHaveProperty('lodash');
    expect(proposed.devDependencies ?? {}).not.toHaveProperty('typescript');

    // terminal.run called with npm uninstall
    expect(ctx.terminal.run).toHaveBeenCalledWith(
      'npm uninstall lodash typescript',
      tmpDir,
      expect.anything()
    );

    expect(result.isError).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// npmSearchTool
// ---------------------------------------------------------------------------

describe('npmSearchTool', () => {
  it('formats results as name@version - description\\n  homepage', async () => {
    const mockResponse = {
      objects: [
        {
          package: {
            name: 'axios',
            version: '1.6.0',
            description: 'Promise based HTTP client',
            links: { homepage: 'https://axios-http.com' }
          }
        }
      ]
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => mockResponse
    } as unknown as Response);

    const result = await npmSearchTool.execute({ query: 'axios' }, makeCtx());

    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(result.isError).toBeUndefined();
    expect(result.content).toBe(
      'axios@1.6.0 - Promise based HTTP client\n  https://axios-http.com'
    );

    fetchSpy.mockRestore();
  });
});
