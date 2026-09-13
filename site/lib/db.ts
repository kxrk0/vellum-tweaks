import { Pool } from 'pg';

/**
 * One pool for the process.
 *
 * Next's dev server re-evaluates modules on every edit, so a module-level
 * `new Pool()` leaks a pool per reload until Postgres refuses connections. The
 * global cache is the standard escape and costs nothing in production, where
 * the module is evaluated once.
 */
declare global {
  // eslint-disable-next-line no-var
  var __vellumPool: Pool | undefined;
}

function create(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not set. The site runs without it — every page that does ' +
        'not touch an account renders — but anything that reads or writes one fails here.'
    );
  }
  return new Pool({
    connectionString,
    // The box runs one Node process behind Caddy; ten connections is more than
    // its concurrency and well under Postgres's default hundred.
    max: 10,
    idleTimeoutMillis: 30_000,
    // Never let a query hang the request: Caddy would hold the socket open and
    // the page would spin rather than fail.
    connectionTimeoutMillis: 5_000,
  });
}

export function db(): Pool {
  if (!globalThis.__vellumPool) globalThis.__vellumPool = create();
  return globalThis.__vellumPool;
}

/** True when the site was given a database at all — pages check before reading. */
export function hasDb(): boolean {
  return Boolean(process.env.DATABASE_URL);
}
