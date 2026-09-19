/**
 * Pull local dev-server URLs out of a chunk of terminal output.
 *
 * Vite (`➜  Local:   http://localhost:5173/`), Next, CRA, and most dev
 * servers print a localhost URL on startup — the sniffer feeds these to the
 * agent's system prompt and the rail's Preview tab. Kept pure + Electron-free
 * so it can be unit-tested without spinning up a TerminalManager.
 *
 * `127.0.0.1` and `0.0.0.0` both browse as `localhost`, so they're normalized
 * to it (and deduped). The scheme is preserved — an https dev server must be
 * previewed over https, not silently downgraded.
 */

/**
 * `[::]` is the IPv6 wildcard and `[::1]` the IPv6 loopback, and both browse
 * as localhost the same way `0.0.0.0` does.
 *
 * Python prints `Serving HTTP on :: port 8000 (http://[::]:8000/)` on a
 * dual-stack machine and `0.0.0.0` on an IPv4-only one, so leaving these out
 * made the whole thing host-dependent. Traced in this machine's archive: the
 * model started a server through the harness in background mode, the banner
 * was in the very first output block, the registry never learned the port, and
 * `take_screenshot` refused both `localhost:8000` and `127.0.0.1:8000` with
 * "no dev server was started on port 8000 from this session". It gave up and
 * screenshotted `file://` — design mode testing a page nobody was serving.
 *
 * Only the wildcard and the loopback. A bracketed address that is neither —
 * `http://[2001:db8::1]:8000` — is some other machine, not a dev server here.
 */
const DEV_SERVER_RE =
  /(https?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\]|\[::1\]):(\d{2,5})/gi;

export function parseDevServerUrls(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  DEV_SERVER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DEV_SERVER_RE.exec(text)) !== null) {
    const scheme = (m[1] ?? 'http').toLowerCase();
    const port = Number(m[2]);
    // Dev servers live above the privileged range; the guard also drops stray
    // `:80`/`:0` mentions in prose that aren't running servers.
    if (port < 1024 || port > 65535) continue;
    const url = `${scheme}://localhost:${port}`;
    if (!seen.has(url)) { seen.add(url); out.push(url); }
  }
  return out;
}
