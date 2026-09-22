/**
 * agent-view-guard — what the seeing agent is allowed to LOOK at.
 *
 * `net-guard`'s `assertPublicHttpUrl` is the right rule for a fetch: the model
 * picks the URL, injected page content can steer it, and a raw request can
 * reach cloud metadata, the app's own loopback API, or a LAN device. It was
 * also, until now, the rule for `take_screenshot` and `browser_navigate` — and
 * that made the design loop structurally impossible to run. The protocol says
 * "screenshot the app after every UI change"; the two things there are ever to
 * screenshot are a file the agent just wrote and a dev server it just started,
 * and both were refused. Measured on one ordinary task (user report
 * 2026-09-13): three screenshot calls, three refusals, and a turn that ended
 * "görsel doğrulama yapamadım" with a page nobody had looked at.
 *
 * The gate this opens is narrow and it is opened on evidence, not on trust:
 *
 *  1. `file://` — only inside the workspace root, enforced by
 *     `WorkspaceService.resolvePath`, which is the same containment check
 *     every file tool funnels through. The agent can already `read_file` any
 *     of those bytes; rendering them reveals nothing it could not print.
 *  2. Loopback http(s) — only on a port THIS app watched a process bind, via
 *     the terminal's dev-server sniffer. That is a server the user's own
 *     session started, not an arbitrary internal address. A port nobody
 *     started is still refused.
 *  3. `.vellum/env.yaml allowedHosts` — user-committed config, unchanged.
 *  4. Everything else — `assertPublicHttpUrl`, unchanged.
 *
 * What stays blocked: 169.254.169.254, private LAN ranges, a hostname that
 * resolves to loopback, `file://` outside the workspace, and any loopback port
 * the app has no record of.
 *
 * And, since 2026-09-22, whatever LOCAL-ONLY mode blocks. That is a different
 * question from SSRF — this one is the user's own switch rather than a defence
 * against the model — and nothing here was asking it: `take_screenshot` opens
 * a hidden BrowserWindow, `browser` drives the rail's <webview>, both are
 * Chromium, and the egress gate patches `globalThis.fetch` and node's
 * http/https, which sees neither. The first three cases above are all on this
 * machine or in the user's own committed config, so they return before it.
 */

import { fileURLToPath } from 'node:url';
import { assertPublicHttpUrl, BlockedUrlError } from './net-guard';
import { outboundBlocked } from '../privacy/egress-gate';
import type { WorkspaceService } from '../workspace/service';
import type { TerminalRunner } from '../tools/types';

export interface AgentViewContext {
  workspace: WorkspaceService;
  terminal?: TerminalRunner;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (LOOPBACK_HOSTS.has(h)) return true;
  // The whole 127/8 block, not just .0.1 — a dev server on 127.0.0.2 is the
  // same machine.
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** The port a URL talks to, with http/https defaults filled in. */
function portOf(url: URL): string {
  if (url.port) return url.port;
  return url.protocol === 'https:' ? '443' : '80';
}

/**
 * True when the terminal has seen a dev server bind this port. Host is not
 * compared: the sniffer normalises 0.0.0.0 to localhost, and a server bound on
 * one loopback alias answers on the others.
 */
/**
 * What to say when a loopback URL is not a server the harness knows about.
 *
 * The old sentence was "Start it with execute_command (background: "start"),
 * then screenshot the URL it reports" — which is exactly what the model had
 * just done when this fired in the archive. The sniffer had missed Python's
 * `http://[::]:8000/` banner, so the registry was empty and the advice sent
 * the model in a circle; it tried the other spelling of the same address, got
 * the same sentence, and abandoned the served app for `file://`.
 *
 * Three different situations, three different next moves. A port the harness
 * does not know while a session is alive is not the same problem as no server
 * at all, and saying so is the difference between a next step and a dead end.
 */
export function loopbackRefusal(
  port: string | number,
  servers: readonly string[],
  sessions: ReadonlyArray<{ id: string; command: string; running: boolean }>
): string {
  const head = `no dev server was started on port ${port} from this session.`;

  if (servers.length > 0) {
    return `${head} These are running: ${servers.join(', ')} — screenshot one of those, or start the one you meant.`;
  }

  const live = sessions.find((s) => s.running);
  if (live) {
    return (
      `${head} Session ${live.id.slice(0, 8)} is running \`${live.command}\` and has not printed a ` +
      `URL the harness recognised — read it with background: "output" and screenshot the address it shows.`
    );
  }

  return `${head} Start it with execute_command (background: "start"), then screenshot the URL it reports.`;
}

function portWasStartedHere(url: URL, terminal?: TerminalRunner): boolean {
  const servers = terminal?.getDevServers?.() ?? [];
  const want = portOf(url);
  for (const raw of servers) {
    try {
      const known = new URL(raw);
      if (isLoopbackHost(known.hostname) && portOf(known) === want) return true;
    } catch { /* the sniffer can emit a malformed line; skip it */ }
  }
  return false;
}

/**
 * Throw `BlockedUrlError` unless the agent may render `raw`. Returns the URL
 * so callers can use the parsed form.
 *
 * `hostAllowlist` is the workspace's `.vellum/env.yaml allowedHosts`, already
 * loaded by the caller; entries match either `host:port` or the bare hostname.
 */
/**
 * What a browser is FOR. Chromium will happily render `script.js` as a wall of
 * plain text, and a model reaching for the browser to read source does exactly
 * that: it spends a navigation and a screenshot to get bytes `read_file`
 * returns directly, and leaves the user's preview tab showing a text dump of
 * their own source (user screenshot 2026-09-14).
 *
 * A page, a picture and a PDF render. Everything else inside the workspace is
 * source, and source is read.
 */
const RENDERABLE_FILE_EXT = new Set([
  '.html', '.htm', '.xhtml', '.svg', '.pdf',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.bmp', '.ico',
]);

function assertRenderable(filePath: string): void {
  const dot = filePath.lastIndexOf('.');
  const slash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  // No extension at all is usually a directory, and a directory listing is a
  // legitimate thing to open.
  if (dot < 0 || dot < slash) return;
  const ext = filePath.slice(dot).toLowerCase();
  if (RENDERABLE_FILE_EXT.has(ext)) return;
  throw new BlockedUrlError(
    `${ext} is source, not a page — the browser would show it as plain text. ` +
      `Use read_file to read it. Open the HTML that loads it if you want to see the result.`
  );
}

export async function assertAgentViewable(
  raw: string,
  ctx: AgentViewContext,
  hostAllowlist: readonly string[] = []
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BlockedUrlError(`invalid URL: ${raw}`);
  }

  if (url.protocol === 'file:') {
    let filePath: string;
    try {
      filePath = fileURLToPath(url);
    } catch {
      throw new BlockedUrlError(`not a readable file URL: ${raw}`);
    }
    try {
      // Throws when the path escapes the workspace root — the same guard the
      // file tools use, so "what the agent may render" and "what the agent may
      // read" cannot drift apart.
      ctx.workspace.resolvePath(filePath);
    } catch {
      throw new BlockedUrlError(
        `file:// is limited to the workspace, and ${filePath} is outside it. ` +
          `Serve the file over a local dev server and screenshot that instead.`
      );
    }
    assertRenderable(filePath);
    return url;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedUrlError(`scheme not allowed: ${url.protocol} (only http/https/file)`);
  }

  if (hostAllowlist.includes(url.host) || hostAllowlist.includes(url.hostname)) {
    return url;
  }

  if (isLoopbackHost(url.hostname)) {
    if (portWasStartedHere(url, ctx.terminal)) return url;
    throw new BlockedUrlError(
      loopbackRefusal(
        portOf(url),
        ctx.terminal?.getDevServers?.() ?? [],
        ctx.terminal?.listBackground?.() ?? []
      )
    );
  }

  // Local-only mode, which nothing here asked about until 2026-09-22.
  // `take_screenshot` opens a hidden BrowserWindow and `browser` drives the
  // rail's <webview>: both are Chromium, so the egress gate's patches on
  // `globalThis.fetch` and node's http/https see neither, and this guard is
  // the one chokepoint they share. It sits ABOVE `assertPublicHttpUrl`
  // because that resolves the hostname — a DNS query is outbound too, and it
  // hands the name to the user's resolver whether or not the page loads.
  //
  // Everything the design loop needs has already returned above: a file in
  // the workspace, a dev server this session started, and a host the
  // workspace committed to `.vellum/env.yaml`.
  if (outboundBlocked(url.toString()) !== null) {
    throw new BlockedUrlError(
      `local-only mode is on, so ${url.hostname} cannot be opened. ` +
        `Screenshot a file in the workspace or a dev server started from this ` +
        `session, or add the host to .vellum/env.yaml allowedHosts.`
    );
  }

  return assertPublicHttpUrl(url.toString());
}
