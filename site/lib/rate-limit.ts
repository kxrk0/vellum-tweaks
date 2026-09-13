import crypto from 'node:crypto';

/**
 * A fixed-window limiter for the three endpoints anyone on the internet can
 * reach without an account.
 *
 * `POST /api/device/code` writes a row and needs no credential — that is the
 * whole point of a device handshake — so without this, filling `device_codes`
 * costs an attacker one loop. The other two are cheaper to abuse but not free:
 * a refresh does signature verification and a mint.
 *
 * In memory, on purpose, and that is a real trade rather than a shortcut:
 *
 *   - One Node process serves this site behind Caddy, so a per-process counter
 *     IS the counter. A Postgres-backed one would add a write to the path whose
 *     write volume is the thing being limited.
 *   - A restart forgets everything. The window is minutes; a deploy handing
 *     one attacker one fresh window is not worth a storage dependency.
 *   - Nothing is persisted, which keeps the privacy policy true: the key is a
 *     truncated hash of the address, it lives only in this process's memory,
 *     and it is gone within the hour whether the process restarts or not.
 */

interface Window {
  count: number;
  /** ms epoch when this window resets. */
  resetAt: number;
}

/**
 * On `globalThis`, not in module scope.
 *
 * The route handlers are bundled into separate server chunks and each one gets
 * its own copy of this module's scope — so a plain `const windows = new Map()`
 * is a counter per chunk, and per re-evaluation, which counts nothing. It was
 * written that way first and measured: eleven requests against a limit of ten
 * all answered 200. `lib/db.ts` keeps the connection pool here for the same
 * reason, and says so.
 */
declare global {
  // eslint-disable-next-line no-var
  var __vellumRateWindows: Map<string, Window> | undefined;
}

const windows: Map<string, Window> = (globalThis.__vellumRateWindows ??= new Map());

/**
 * Size cap, so a flood of distinct addresses cannot grow this map without
 * bound. Past it the oldest windows are dropped: a limiter that runs a machine
 * out of memory has become the outage it was there to prevent.
 */
const MAX_KEYS = 20_000;

function sweep(now: number): void {
  for (const [key, win] of windows) {
    if (win.resetAt <= now) windows.delete(key);
  }
  if (windows.size <= MAX_KEYS) return;
  // Still too many live windows: drop the ones closest to expiring.
  const byReset = [...windows.entries()].sort((a, b) => a[1].resetAt - b[1].resetAt);
  for (const [key] of byReset.slice(0, windows.size - MAX_KEYS)) windows.delete(key);
}

/**
 * The caller's address.
 *
 * `CF-Connecting-IP` first, and that is not a preference — it is the only
 * header here that names a person. This site sits behind Cloudflare, so
 * `X-Forwarded-For` arrives holding the Cloudflare EDGE that relayed the
 * request, and the edge rotates per request: measured in production, three
 * requests from one machine came through 162.158.14.78, 162.158.19.128 and
 * 162.158.14.78 again. A limiter keyed on that counts Cloudflare's data
 * centres, not callers, and lets a single client through forever — which is
 * exactly what the first version of this did.
 *
 * What this is NOT: an authorization boundary. Anything that reaches the
 * origin directly, bypassing Cloudflare, can put whatever it likes in that
 * header. This is a flood guard on endpoints that are individually cheap and
 * idempotent; the thing that would make it a boundary is locking the origin to
 * Cloudflare, which is a change to the network and not to this file.
 *
 * The address is hashed and truncated before it is used as a key. It is never
 * stored, never logged, and never leaves this process — it exists only so two
 * requests from one place can be counted together.
 */
export function callerKey(req: Request): string {
  const address =
    req.headers.get('cf-connecting-ip')?.trim() ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';
  return crypto.createHash('sha256').update(address).digest('base64url').slice(0, 16);
}

/**
 * Count one hit. Returns false when the caller is over the limit for this
 * window, along with when they may try again.
 */
export function allow(
  bucket: string,
  key: string,
  limit: number,
  windowMs: number
): { ok: true } | { ok: false; retryAfterSeconds: number } {
  const now = Date.now();
  if (windows.size > 512) sweep(now);

  const id = `${bucket}:${key}`;
  const win = windows.get(id);
  if (!win || win.resetAt <= now) {
    windows.set(id, { count: 1, resetAt: now + windowMs });
    return { ok: true };
  }
  if (win.count >= limit) {
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((win.resetAt - now) / 1000)) };
  }
  win.count += 1;
  return { ok: true };
}

/** The 429 every limited route answers with, shaped the same way each time. */
export function tooMany(retryAfterSeconds: number): Response {
  return Response.json(
    { error: 'slow_down', retryAfter: retryAfterSeconds },
    { status: 429, headers: { 'retry-after': String(retryAfterSeconds) } }
  );
}
