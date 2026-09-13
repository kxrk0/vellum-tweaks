-- Vellum Code accounts. Applied by scripts/provision-db.mjs, which is
-- idempotent: every statement here must be safe to run against a database
-- that already has it.
--
-- Auth.js's Postgres adapter owns the first four tables and dictates their
-- shape (column names included — "emailVerified" is quoted because the adapter
-- queries it camel-cased). Everything below the divider is ours.

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255),
  email VARCHAR(255) UNIQUE,
  "emailVerified" TIMESTAMPTZ,
  image TEXT
);

CREATE TABLE IF NOT EXISTS accounts (
  id SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(255) NOT NULL,
  provider VARCHAR(255) NOT NULL,
  "providerAccountId" VARCHAR(255) NOT NULL,
  refresh_token TEXT,
  access_token TEXT,
  expires_at BIGINT,
  id_token TEXT,
  scope TEXT,
  session_state TEXT,
  token_type TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS accounts_provider_account
  ON accounts(provider, "providerAccountId");

CREATE TABLE IF NOT EXISTS sessions (
  id SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires TIMESTAMPTZ NOT NULL,
  "sessionToken" VARCHAR(255) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS verification_token (
  identifier TEXT NOT NULL,
  expires TIMESTAMPTZ NOT NULL,
  token TEXT NOT NULL,
  PRIMARY KEY (identifier, token)
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Ours.

-- One row per account. A user with no row is free; the absence IS the free
-- tier, so nothing has to be written when someone signs up.
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tier TEXT NOT NULL CHECK (tier IN ('pro', 'max')),
  -- NULL means it does not expire on a schedule (a comped seat, a lifetime
  -- grant). A date in the past is an expired subscription, not a deleted row:
  -- the history is what tells us someone lapsed rather than never paid.
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every machine that has activated a license, so a person can see what is
-- signed in as them and revoke one they no longer have.
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  platform TEXT,
  app_version TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS devices_user ON devices(user_id);

-- The desktop sign-in handshake (RFC 8628 device authorization, trimmed to
-- what one app needs). The app posts for a pair of codes, shows the user_code,
-- and polls with the device_code while the person approves in their browser.
-- The app never holds a client secret, and no embedded web view is involved.
CREATE TABLE IF NOT EXISTS device_codes (
  device_code TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,
  -- NULL until someone approves it in the browser.
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  platform TEXT,
  app_version TEXT,
  approved_at TIMESTAMPTZ,
  -- Set when the app has collected the license, so one approval mints one
  -- token and a replayed poll gets nothing.
  claimed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_codes_expiry ON device_codes(expires_at);

-- When the license this device currently holds runs out. Written at mint, so
-- "renews in N days" is read rather than recomputed from a token the server
-- does not keep a copy of.
ALTER TABLE devices ADD COLUMN IF NOT EXISTS license_expires_at TIMESTAMPTZ;

-- What has happened to this account.
--
-- Not a surveillance log: no IP address, no user agent, no request. The
-- detail carries the device's own label, its version and the tier — the facts
-- a person needs to answer "what happened to my account", and nothing that
-- answers "where were you". History cannot be backfilled, which is why the
-- table exists before anything reads it in anger.
CREATE TABLE IF NOT EXISTS account_events (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (
    kind IN ('signed_in', 'device_connected', 'device_revoked', 'device_renewed', 'plan_changed')
  ),
  detail JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Every read is "this user's, newest first".
CREATE INDEX IF NOT EXISTS account_events_user ON account_events(user_id, created_at DESC);
