import { describe, it, expect, vi } from 'vitest';
import { LspHost } from './lsp-host';
import { LspClient } from './lsp-client';

/**
 * `read_file` cuts a file at 500 lines and appends the file's symbols so the
 * model can choose what to read next rather than pull the whole thing in. That
 * outline is the only thing that makes the cut affordable.
 *
 * On the generic LSP path it never arrived. `documentSymbol` was sent for a URI
 * the server had never been told about: a server answers that request out of
 * its own document store, and the store is filled by `didOpen`. The reply was
 * an empty list, which this code cannot tell apart from a file with no symbols,
 * so it returned null — and every Python, Go or Rust read was cut with no shape
 * offered for the rest. The rule was already written two functions down in
 * `_lspPreview`; this path just never followed it.
 */
describe('LspHost.outline — generic LSP path', () => {
  interface FakeClient {
    isDocumentOpen: ReturnType<typeof vi.fn>;
    openDocument: ReturnType<typeof vi.fn>;
    closeDocument: ReturnType<typeof vi.fn>;
    documentSymbol: ReturnType<typeof vi.fn>;
  }

  /** The server only knows about documents it was sent — like a real one. */
  function mkClient(
    symbolsByUri: Record<string, unknown[]>,
    alreadyOpen = false
  ): FakeClient {
    const open = new Set<string>();
    if (alreadyOpen) open.add('*');
    const client: FakeClient = {
      isDocumentOpen: vi.fn((uri: string) => open.has(uri) || open.has('*')),
      openDocument: vi.fn((uri: string) => { open.add(uri); }),
      closeDocument: vi.fn((uri: string) => { open.delete(uri); }),
      documentSymbol: vi.fn(async (uri: string) =>
        open.has(uri) || open.has('*') ? (symbolsByUri[uri] ?? []) : []
      ),
    };
    return client;
  }

  function mkHost(client: FakeClient | null, languageId: string | null = 'python'): LspHost {
    const host = new LspHost();
    (host as unknown as { registry: unknown }).registry = {
      languageIdForFile: () => languageId,
      clientForFile: async () => client,
    };
    return host;
  }

  const PY = process.platform === 'win32' ? 'C:\\repo\\app.py' : '/repo/app.py';
  const uriOf = (host: LspHost, p: string): string =>
    (host as unknown as { _toUri(p: string): string })._toUri(p);

  const sym = (name: string, kind: number, line: number): unknown => ({
    name,
    kind,
    range: { start: { line: line - 1, character: 0 }, end: { line, character: 0 } },
    selectionRange: { start: { line: line - 1, character: 0 }, end: { line: line - 1, character: 5 } },
  });

  it('opens the document before asking about it, so the symbols come back', async () => {
    const host = mkHost(mkClient({}));
    const client = (await (host as unknown as {
      registry: { clientForFile(p: string): Promise<FakeClient> };
    }).registry.clientForFile(PY));
    const uri = uriOf(host, PY);
    // 12 = Function, 5 = Class — the kinds worth naming in an outline.
    (client.documentSymbol as ReturnType<typeof vi.fn>).mockImplementation(
      async (u: string) => (client.isDocumentOpen(u) ? [sym('main', 12, 10)] : [])
    );

    const out = await host.outline(PY, 2, 'def main():\n    pass\n');

    expect(client.openDocument).toHaveBeenCalledWith(uri, 'python', 'def main():\n    pass\n');
    expect(out).not.toBeNull();
    expect(out?.[0]?.name).toBe('main');
  });

  it('closes a document it opened, and leaves the editor\'s own alone', async () => {
    const opened = mkClient({}, false);
    const hostA = mkHost(opened);
    (opened.documentSymbol as ReturnType<typeof vi.fn>).mockResolvedValue([sym('main', 12, 1)]);
    await hostA.outline(PY, 2, 'x');
    expect(opened.closeDocument).toHaveBeenCalledWith(uriOf(hostA, PY));

    const already = mkClient({}, true);
    const hostB = mkHost(already);
    (already.documentSymbol as ReturnType<typeof vi.fn>).mockResolvedValue([sym('main', 12, 1)]);
    await hostB.outline(PY, 2, 'x');
    expect(already.openDocument).not.toHaveBeenCalled();
    expect(already.closeDocument).not.toHaveBeenCalled();
  });

  it('still closes the document when the request throws', async () => {
    const client = mkClient({});
    const host = mkHost(client);
    (client.documentSymbol as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('timed out'));

    expect(await host.outline(PY, 2, 'x')).toBeNull();
    expect(client.closeDocument).toHaveBeenCalledWith(uriOf(host, PY));
  });

  it('returns null — never an invented shape — when nobody can answer', async () => {
    expect(await mkHost(null).outline(PY, 2, 'x')).toBeNull();
    expect(await mkHost(mkClient({}), null).outline(PY, 2, 'x')).toBeNull();
  });

  it('reads the file itself when the caller has no content in hand', async () => {
    // `outline` is public API; only `read_file` happens to have the bytes.
    const client = mkClient({});
    const host = mkHost(client);
    (client.documentSymbol as ReturnType<typeof vi.fn>).mockResolvedValue([sym('main', 12, 1)]);
    // A path that does not exist makes the read throw, which the catch turns
    // into null — proving the read is what supplies the text.
    const missing = process.platform === 'win32' ? 'C:\\repo\\nope.py' : '/repo/nope.py';
    expect(await host.outline(missing, 2)).toBeNull();
    expect(client.openDocument).not.toHaveBeenCalled();
  });
});

/**
 * A request that never comes back used to wait forever: the promise settled
 * only on the server's reply or on the process exiting. A wedged language
 * server hung its caller — and one of those callers is `read_file`, through
 * `outline`, so a stuck server could take a tool call down with it.
 */
describe('LspClient request deadline', () => {
  /** A client with a stdin that accepts writes and a server that never answers.
   *  `writable` because that is what the code checks and what a real
   *  `ChildProcess.stdin` reports: a pipe object alone proves nothing, the
   *  process behind it may already be gone (see core/watch-guard). */
  function mkSilentClient(): LspClient {
    const client = new LspClient('nonexistent-server', [], '/repo');
    (client as unknown as { proc: unknown; initialized: boolean }).proc = {
      stdin: { write: () => true, writable: true },
    };
    (client as unknown as { initialized: boolean }).initialized = true;
    return client;
  }

  it('rejects a request the server never answers, naming the method', async () => {
    vi.useFakeTimers();
    try {
      const client = mkSilentClient();
      const pending = client.documentSymbol('file:///a.py');
      const settled = pending.then(
        () => 'resolved',
        (e: Error) => e.message
      );
      await vi.advanceTimersByTimeAsync(11_000);
      expect(await settled).toContain("'textDocument/documentSymbol' timed out");
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the timed-out request so a late reply cannot settle it twice', async () => {
    vi.useFakeTimers();
    try {
      const client = mkSilentClient();
      const pending = client.documentSymbol('file:///a.py').catch(() => 'rejected');
      await vi.advanceTimersByTimeAsync(11_000);
      expect(await pending).toBe('rejected');
      expect(
        (client as unknown as { pending: Map<number, unknown> }).pending.size
      ).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an answered request clears its timer instead of leaving one armed', async () => {
    vi.useFakeTimers();
    try {
      const client = mkSilentClient();
      const pending = client.documentSymbol('file:///a.py');
      // Reply the way the stdout parser does.
      const entry = [
        ...(client as unknown as {
          pending: Map<number, { resolve(v: unknown): void }>;
        }).pending.values(),
      ][0];
      entry?.resolve([]);
      expect(await pending).toEqual([]);
      // Past the deadline, nothing is left to fire.
      await vi.advanceTimersByTimeAsync(11_000);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
