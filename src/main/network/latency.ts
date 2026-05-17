import { createConnection } from 'node:net';
import { logger } from '../core/logger';

/**
 * TCP-connect-time RTT probe.
 *
 * Why TCP and not ICMP: most Windows machines block ICMP echo at the
 * firewall by default, and many production game/CDN servers either drop
 * or rate-limit ICMP entirely (Cloudflare's 1.1.1.1 still answers, but
 * Riot's prod servers are behind ALBs that don't). TCP connect time
 * approximates RTT well — the SYN/SYN-ACK round trip dominates the
 * timing — and it works through any path that allows the eventual game
 * traffic. We intentionally don't reuse connections; each probe is a
 * fresh handshake so we measure true path RTT including any per-call
 * route variability.
 *
 * Returns the RTT in milliseconds, or null on timeout/failure (which the
 * caller treats as packet loss for the purpose of jitter/loss math).
 */
export async function probeRtt(
  host: string,
  port: number,
  timeoutMs = 1500
): Promise<number | null> {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    const sock = createConnection({ host, port });
    let settled = false;

    const finish = (rtt: number | null): void => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {
        /* ignore */
      }
      resolve(rtt);
    };

    sock.setNoDelay(true);
    sock.setTimeout(timeoutMs, () => finish(null));
    sock.once('connect', () => {
      const elapsedNs = process.hrtime.bigint() - start;
      const rttMs = Number(elapsedNs) / 1_000_000;
      finish(rttMs);
    });
    sock.once('error', () => finish(null));
  });
}

export interface LatencyTarget {
  /** Stable id used as the IPC reference. */
  id: string;
  /** Display name shown in the dashboard card. */
  label: string;
  /** Sub-label / region, e.g. "NA Central". */
  region?: string;
  host: string;
  port: number;
}

/**
 * Curated set of probe targets. Order matters for default UI rendering.
 * Each target is something a user-facing app actually reaches during
 * gaming, so high latency to one of these means high latency to that
 * specific service in production — not just a generic "internet" probe.
 */
export const DEFAULT_TARGETS: LatencyTarget[] = [
  { id: 'cloudflare', label: 'Cloudflare DNS', region: '1.1.1.1', host: '1.1.1.1', port: 443 },
  { id: 'google-dns', label: 'Google DNS', region: '8.8.8.8', host: '8.8.8.8', port: 443 },
  { id: 'steam', label: 'Steam', region: 'global CDN', host: 'steamcommunity.com', port: 443 },
  { id: 'riot-na', label: 'Riot Games', region: 'NA', host: 'na.leagueoflegends.com', port: 443 },
  { id: 'riot-eu', label: 'Riot Games', region: 'EUW', host: 'euw.leagueoflegends.com', port: 443 },
  { id: 'battlenet', label: 'Battle.net', region: 'global', host: 'us.battle.net', port: 443 },
  { id: 'epic', label: 'Epic Games', region: 'global', host: 'launcher-public-service-prod06.ol.epicgames.com', port: 443 },
  { id: 'discord', label: 'Discord', region: 'gateway', host: 'gateway.discord.gg', port: 443 }
];

/**
 * Probe all default targets concurrently. Returns one entry per target
 * with rtt=null indicating loss/timeout. Renderer accumulates these into
 * sliding windows for jitter / loss / mean computation — main stays
 * stateless, just reports the latest sample.
 */
export async function probeAll(
  targets: LatencyTarget[] = DEFAULT_TARGETS,
  timeoutMs = 1500
): Promise<{ id: string; rtt: number | null }[]> {
  const start = Date.now();
  const results = await Promise.all(
    targets.map(async (t) => ({
      id: t.id,
      rtt: await probeRtt(t.host, t.port, timeoutMs)
    }))
  );
  const ms = Date.now() - start;
  if (ms > 2_000) {
    logger.info(`probeAll completed in ${ms}ms (${results.length} targets)`);
  }
  return results;
}
