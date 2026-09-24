import { describe, it, expect, vi } from 'vitest';
import { LspHost, diffDiagnostics, type PreviewDiagnostic } from './lsp-host';
import { LspClient } from './lsp-client';

/**
 * Edit-time diagnostics were TypeScript-only: `lspPreflight` was guarded by a
 * `.ts|.tsx|.js|...` regex and reached straight into tsserver, so a Python, Go
 * or Rust workspace got nothing — while `lsp-client.ts` and `server-registry.ts`
 * sat fully built and unreachable from the write tools. The two pieces that
 * made the generic path possible are covered here: capturing the diagnostics
 * the server PUSHES, and diffing them without being fooled by line drift.
 */

describe('diffDiagnostics', () => {
  const d = (line: number, text: string, code?: string | number): PreviewDiagnostic =>
    code === undefined ? { line, text } : { line, text, code };

  it('reports only what the proposed content added', () => {
    const baseline = [d(10, 'unused import')];
    const shadow = [d(10, 'unused import'), d(42, 'undefined name "foo"')];
    expect(diffDiagnostics(baseline, shadow)).toEqual([d(42, 'undefined name "foo"')]);
  });

  it('an edit that fixes everything reports nothing', () => {
    expect(diffDiagnostics([d(1, 'boom')], [])).toEqual([]);
  });

  it('a pre-existing error that MOVED is not reported as new', () => {
    // Inserting a line shifts everything below it. A diff by position would
    // call the whole tail of the file newly broken.
    const baseline = [d(10, 'undefined name "foo"')];
    const shadow = [d(31, 'undefined name "foo"')];
    expect(diffDiagnostics(baseline, shadow)).toEqual([]);
  });

  it('separates two diagnostics that differ only by code', () => {
    const baseline = [d(5, 'bad thing', 'E101')];
    const shadow = [d(5, 'bad thing', 'E101'), d(5, 'bad thing', 'E102')];
    expect(diffDiagnostics(baseline, shadow)).toEqual([d(5, 'bad thing', 'E102')]);
  });

  it('an empty baseline means every shadow diagnostic is new', () => {
    const shadow = [d(1, 'a'), d(2, 'b')];
    expect(diffDiagnostics([], shadow)).toEqual(shadow);
  });
});

/**
 * The client's diagnostics plumbing, driven directly. `publishDiagnostics` is a
 * NOTIFICATION — there is no request that asks a server what is wrong with a
 * file — so the only way to read it is to catch the push, which this client
 * used to discard with a comment saying so.
 */
describe('LspClient diagnostics capture', () => {
  /** Reach the private notification handler the stdout parser calls. */
  function publish(client: LspClient, uri: string, diagnostics: unknown[]): void {
    (client as unknown as {
      _onPublishDiagnostics(p: { uri: string; diagnostics: unknown[] }): void;
    })._onPublishDiagnostics({ uri, diagnostics });
  }

  const mk = (): LspClient => new LspClient('nonexistent-server', [], '/repo');

  it('remembers the last published set per URI', () => {
    const c = mk();
    expect(c.latestDiagnostics('file:///a.py')).toBeNull();
    publish(c, 'file:///a.py', [{ range: {}, message: 'boom' }]);
    expect(c.latestDiagnostics('file:///a.py')).toHaveLength(1);
    expect(c.latestDiagnostics('file:///b.py')).toBeNull();
  });

  it('a later publish replaces the earlier one', () => {
    const c = mk();
    publish(c, 'file:///a.py', [{ range: {}, message: 'boom' }]);
    publish(c, 'file:///a.py', []);
    expect(c.latestDiagnostics('file:///a.py')).toEqual([]);
  });

  it('waitForDiagnostics resolves on the next publish', async () => {
    const c = mk();
    const waiting = c.waitForDiagnostics('file:///a.py', 5000);
    publish(c, 'file:///a.py', [{ range: {}, message: 'later' }]);
    const got = await waiting;
    expect(got).toHaveLength(1);
  });

  it('a publish for a different URI does not wake the waiter', async () => {
    vi.useFakeTimers();
    try {
      const c = mk();
      const waiting = c.waitForDiagnostics('file:///a.py', 1000);
      publish(c, 'file:///other.py', [{ range: {}, message: 'not yours' }]);
      await vi.advanceTimersByTimeAsync(1100);
      // Timed out with nothing ever published for a.py.
      expect(await waiting).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('on timeout it falls back to the last known set, because silence means unchanged', async () => {
    vi.useFakeTimers();
    try {
      const c = mk();
      publish(c, 'file:///a.py', [{ range: {}, message: 'existing' }]);
      const waiting = c.waitForDiagnostics('file:///a.py', 1000);
      await vi.advanceTimersByTimeAsync(1100);
      const got = await waiting;
      expect(got).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('closing a document forgets its diagnostics', () => {
    const c = mk();
    publish(c, 'file:///a.py', [{ range: {}, message: 'boom' }]);
    c.closeDocument('file:///a.py');
    expect(c.latestDiagnostics('file:///a.py')).toBeNull();
  });

  it('isDocumentOpen tracks open/close so a temporary open never evicts the editor', () => {
    const c = mk();
    expect(c.isDocumentOpen('file:///a.py')).toBe(false);
    c.openDocument('file:///a.py', 'python', 'x = 1');
    expect(c.isDocumentOpen('file:///a.py')).toBe(true);
    c.closeDocument('file:///a.py');
    expect(c.isDocumentOpen('file:///a.py')).toBe(false);
  });
});

/**
 * LspHost.previewDiagnostics on the generic path. The registry and client are
 * stubbed: spawning pyright to test our own routing would test pyright.
 */
describe('LspHost.previewDiagnostics — generic LSP path', () => {
  interface FakeClient {
    isDocumentOpen: ReturnType<typeof vi.fn>;
    openDocument: ReturnType<typeof vi.fn>;
    changeDocument: ReturnType<typeof vi.fn>;
    closeDocument: ReturnType<typeof vi.fn>;
    waitForDiagnostics: ReturnType<typeof vi.fn>;
  }

  const diag = (line: number, message: string, severity = 1) => ({
    range: { start: { line: line - 1, character: 0 }, end: { line: line - 1, character: 1 } },
    severity,
    message,
  });

  function mkHost(opts: {
    client: FakeClient | null;
    languageId?: string | null;
  }): LspHost {
    const host = new LspHost();
    const registry = {
      languageIdForFile: () => (opts.languageId === undefined ? 'python' : opts.languageId),
      clientForFile: async () => opts.client,
    };
    (host as unknown as { registry: unknown }).registry = registry;
    return host;
  }

  function mkClient(publishes: Array<unknown[] | null>, alreadyOpen = false): FakeClient {
    let call = 0;
    return {
      isDocumentOpen: vi.fn(() => alreadyOpen),
      openDocument: vi.fn(),
      changeDocument: vi.fn(),
      closeDocument: vi.fn(),
      waitForDiagnostics: vi.fn(async () => publishes[call++] ?? null),
    };
  }

  const PY = process.platform === 'win32' ? 'C:\\repo\\app.py' : '/repo/app.py';

  it('reports the errors the proposed content introduced', async () => {
    const client = mkClient([
      [diag(3, 'unused import "os"')],
      [diag(3, 'unused import "os"'), diag(9, '"widht" is not defined')],
    ]);
    const host = mkHost({ client });

    const out = await host.previewDiagnostics(PY, 'before', 'after', 1000);
    expect(out).toEqual([{ line: 9, text: '"widht" is not defined' }]);
  });

  it('returns null when the language has no registered server', async () => {
    const host = mkHost({ client: null, languageId: null });
    expect(await host.previewDiagnostics(PY, 'a', 'b', 1000)).toBeNull();
  });

  it('returns null when the server binary is missing', async () => {
    const host = mkHost({ client: null });
    expect(await host.previewDiagnostics(PY, 'a', 'b', 1000)).toBeNull();
  });

  it('returns null — not an empty list — when no baseline ever arrived', async () => {
    // A server still indexing publishes nothing. Without a baseline every
    // error it reports later would look introduced by this edit, so the
    // honest answer is "nobody looked", not "nothing is wrong".
    const client = mkClient([null]);
    const host = mkHost({ client });
    expect(await host.previewDiagnostics(PY, 'a', 'b', 1000)).toBeNull();
  });

  it('treats silence AFTER a baseline as unchanged', async () => {
    // Many servers publish only when the diagnostic set changes.
    const client = mkClient([[diag(1, 'pre-existing')], null]);
    const host = mkHost({ client });
    expect(await host.previewDiagnostics(PY, 'a', 'b', 1000)).toEqual([]);
  });

  it('ignores warnings and hints — an edit is not wrong for provoking a lint', async () => {
    const client = mkClient([
      [],
      [diag(4, 'line too long', 2), diag(5, 'consider a docstring', 3), diag(6, 'real error', 1)],
    ]);
    const host = mkHost({ client });
    expect(await host.previewDiagnostics(PY, 'a', 'b', 1000)).toEqual([
      { line: 6, text: 'real error' },
    ]);
  });

  it('closes a document it opened itself', async () => {
    const client = mkClient([[], []]);
    const host = mkHost({ client });
    await host.previewDiagnostics(PY, 'a', 'b', 1000);
    expect(client.openDocument).toHaveBeenCalledOnce();
    expect(client.closeDocument).toHaveBeenCalledOnce();
  });

  it('leaves a document the editor already had open, restored to the real content', async () => {
    const client = mkClient([[], []], true);
    const host = mkHost({ client });
    await host.previewDiagnostics(PY, 'REAL', 'PROPOSED', 1000);

    expect(client.openDocument).not.toHaveBeenCalled();
    expect(client.closeDocument).not.toHaveBeenCalled();
    // Last write wins: the server must end up looking at the file on disk,
    // not at an edit that was never applied.
    const writes = client.changeDocument.mock.calls.map((c) => c[1]);
    expect(writes[writes.length - 1]).toBe('REAL');
  });

  it('restores the document even when the wait throws', async () => {
    const client = mkClient([[]]);
    client.waitForDiagnostics = vi.fn(async () => {
      throw new Error('server died mid-request');
    });
    const host = mkHost({ client });

    // previewDiagnostics swallows the failure — a crashing server must never
    // block an edit — but the restore still has to run.
    expect(await host.previewDiagnostics(PY, 'a', 'b', 1000)).toBeNull();
    expect(client.closeDocument).toHaveBeenCalledOnce();
  });
});

describe('LspHost.outline', () => {
  const navNode = (
    text: string,
    kind: string,
    line: number,
    childItems?: unknown[],
    endLine = line
  ) => ({ text, kind, kindModifiers: '', spans: [{ start: { line, offset: 1 }, end: { line: endLine, offset: 1 } }], childItems });

  function hostWithTs(tree: unknown, running = true): LspHost {
    const host = new LspHost();
    (host as unknown as { ts: unknown }).ts = {
      isRunning: () => running,
      // tsserver answers `navtree` out of its own document store, so the
      // real path opens the file first — on an unopened one it does not
      // come back empty, it throws `No Project`. A stub without this is a
      // stub of a class that does not exist.
      openFile: async () => undefined,
      navTree: async () => tree,
    };
    return host;
  }

  const TS = process.platform === 'win32' ? 'C:\\repo\\a.ts' : '/repo/a.ts';
  const PY = process.platform === 'win32' ? 'C:\\repo\\a.py' : '/repo/a.py';
  const PY_SOURCE = 'class Handler:\n    def run(self): pass\n';

  it('flattens a tsserver nav tree, dropping the file root node', async () => {
    const tree = navNode('a.ts', 'module', 1, [
      navNode('Agent', 'class', 195, [navNode('runLoop', 'method', 536, undefined, 700)], 900),
    ]);
    const out = await hostWithTs(tree).outline(TS);
    // The span's END is kept: it is what `read_file`'s `symbol` reads to.
    expect(out).toEqual([
      { line: 195, name: 'Agent', kind: 'class', depth: 0, endLine: 900 },
      { line: 536, name: 'runLoop', kind: 'method', depth: 1, endLine: 700 },
    ]);
  });

  it('stops at maxDepth instead of unrolling a deep file', async () => {
    const tree = navNode('a.ts', 'module', 1, [
      navNode('A', 'class', 10, [navNode('b', 'method', 20, [navNode('c', 'function', 30)])]),
    ]);
    const out = await hostWithTs(tree).outline(TS, 1);
    expect(out?.map((s) => s.name)).toEqual(['A', 'b']);
  });

  it('returns null when tsserver is not running', async () => {
    expect(await hostWithTs(null, false).outline(TS)).toBeNull();
  });

  it('returns null when the nav tree is empty', async () => {
    expect(await hostWithTs(null).outline(TS)).toBeNull();
  });

  it('maps LSP document symbols, converting 0-based lines and kind numbers', async () => {
    const host = new LspHost();
    (host as unknown as { registry: unknown }).registry = {
      languageIdForFile: () => 'python',
      // A real client is told about the document first; this stub carries the
      // same three calls the host makes, or it models a server that answers
      // about files it was never sent.
      clientForFile: async () => ({
        isDocumentOpen: () => false,
        openDocument: () => undefined,
        closeDocument: () => undefined,
        documentSymbol: async () => [
          {
            name: 'Handler',
            kind: 5, // class
            range: { start: { line: 9 }, end: { line: 40 } },
            // A server that sends no end leaves `endLine` absent, never 0.
            children: [{ name: 'run', kind: 6, range: { start: { line: 14 } } }],
          },
        ],
      }),
    };
    // The content is passed the way `read_file` passes it — the host reads
    // from disk only when a caller has nothing in hand, and this path has no
    // file on disk to read.
    expect(await host.outline(PY, 2, PY_SOURCE)).toEqual([
      { line: 10, name: 'Handler', kind: 'class', depth: 0, endLine: 41 },
      { line: 15, name: 'run', kind: 'method', depth: 1 },
    ]);
  });

  it('returns null when no server serves the language', async () => {
    const host = new LspHost();
    (host as unknown as { registry: unknown }).registry = {
      languageIdForFile: () => null,
      clientForFile: async () => null,
    };
    expect(await host.outline(PY)).toBeNull();
  });

  it('swallows a server that throws — an outline is a nicety, not a gate', async () => {
    const host = new LspHost();
    (host as unknown as { registry: unknown }).registry = {
      languageIdForFile: () => 'python',
      clientForFile: async () => {
        throw new Error('server died');
      },
    };
    expect(await host.outline(PY)).toBeNull();
  });
});
