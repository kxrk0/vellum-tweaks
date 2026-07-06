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

const DEV_SERVER_RE = /(https?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0):(\d{2,5})/gi;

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
