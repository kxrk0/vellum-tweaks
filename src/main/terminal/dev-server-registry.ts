/**
 * Which local URLs are actually being served right now.
 *
 * The sniffer reads every terminal chunk for a local URL so the agent knows
 * where the running app lives without asking. That list was kept by TIME alone
 * — a URL stayed for thirty minutes from the last time it appeared in output,
 * whether or not the process that printed it was still alive.
 *
 * So: the agent starts a dev server, it prints its URL, the process dies (or
 * the user stops it, or the background session is stopped), and for up to half
 * an hour the system prompt goes on saying "Running dev servers:
 * http://localhost:5173". The agent then screenshots a URL nobody serves —
 * which is the exact failure `startBackground` already guards against two
 * functions away, in its own words: "the shell outlived a command that died, so
 * `running` reported true for a dev server that never bound its port — and the
 * model would go screenshot a URL that was never served".
 *
 * A URL is now tied to the sessions that printed it and is forgotten when the
 * last of them exits. The time cut stays as a backstop for the other way a
 * server dies: the session lives on and the server inside it stops answering,
 * which nothing here can observe.
 *
 * Sessions are a SET, not one id, because a URL is often printed more than
 * once — the dev server prints it, and a later `curl` or a second terminal
 * echoes it. Dropping it when any one of those exits would take the live server
 * down with the mention of it.
 */

/** How long a URL survives with no further sighting. */
export const DEV_SERVER_TTL_MS = 30 * 60 * 1000;

interface Sighting {
  /** Last time this URL appeared in any output. */
  seenAt: number;
  /** Sessions that have printed it and are still open. */
  sessions: Set<string>;
}

export class DevServerRegistry {
  private urls = new Map<string, Sighting>();

  /** A URL appeared in `sessionId`'s output. `now` is injectable so the
   *  clock can be tested, symmetrically with `list`. */
  note(url: string, sessionId: string, now = Date.now()): void {
    const found = this.urls.get(url);
    if (found) {
      found.seenAt = now;
      found.sessions.add(sessionId);
      return;
    }
    this.urls.set(url, { seenAt: now, sessions: new Set([sessionId]) });
  }

  /**
   * A session ended. Any URL it was the last live printer of is gone with it.
   *
   * A URL nobody is left to serve is dropped immediately rather than waiting
   * out the clock: the clock is for servers that die quietly, not for ones we
   * watched exit.
   */
  forgetSession(sessionId: string): void {
    for (const [url, s] of this.urls) {
      if (!s.sessions.delete(sessionId)) continue;
      if (s.sessions.size === 0) this.urls.delete(url);
    }
  }

  /** Live URLs, newest sighting first. Stale entries pruned on read. */
  list(now = Date.now()): string[] {
    const cutoff = now - DEV_SERVER_TTL_MS;
    for (const [url, s] of this.urls) {
      if (s.seenAt < cutoff) this.urls.delete(url);
    }
    return [...this.urls.entries()].sort((a, b) => b[1].seenAt - a[1].seenAt).map(([url]) => url);
  }
}
