import type { ApiServerStatus } from '@shared/types';

/**
 * The lines `vellum serve` prints once it is listening.
 *
 * It printed the URL, the workspace and how to quit — and every route but
 * `GET /v1/status` needs a bearer token, so the command handed back a
 * terminal from which nothing could be called. The token was in
 * `runServe`'s own `status` variable; `start()` returns it.
 *
 * Separate from `serve.ts` so a test can read it: that module imports the
 * persistence bridge, which loads `better-sqlite3` at import time, and the
 * banner has nothing to do with a native binding.
 */
export function serveBanner(status: ApiServerStatus, workspaceRoot: string): string {
  const url = `http://127.0.0.1:${status.port}`;
  const lines = [`vellum serve listening on ${url}`, `  workspace: ${workspaceRoot}`];

  if (status.token) {
    lines.push(
      `  auth:      every route but /v1/status needs a bearer token`,
      // The token rides INLINE. `$(cat …)` is bash, and this CLI runs under
      // PowerShell as often as not; a line that works on one of the two
      // shells this app ships with is a wrong fact half the time.
      `    curl -H "Authorization: Bearer ${status.token}" ${url}/v1/tools`
    );
    if (status.readToken) {
      lines.push(`    read-only token (GET only, for a dashboard): ${status.readToken}`);
    }
    if (status.tokenPath) {
      // A second terminal needs them, and the session's are gone on Ctrl+C.
      lines.push(`  tokens also written to ${status.tokenPath}[-ro]`);
    }
  } else {
    // A started server always has one. If it ever does not, say so rather
    // than print `Bearer null` as though it were usable.
    lines.push(`  auth:      no token was issued — only GET /v1/status will answer`);
  }

  lines.push('  press Ctrl+C to stop');
  return lines.join('\n') + '\n';
}
