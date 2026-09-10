/**
 * Brand facts that both sides of the IPC boundary need.
 *
 * These used to be literals in three files across two different domains, and
 * none of them was the domain the product actually uses: the plugin
 * marketplace fetched `vellum.dev`, the Upgrade button opened `vellum.dev/pro`
 * and OpenRouter was told this app is `vellumtweaks.com` — a name from before
 * the rename. All three were wrong at once and nothing reported it; they were
 * found on 2026-09-10 while choosing the real domain.
 *
 * One constant, read on both sides, is what stops a rename from having to be
 * remembered in three places. `brand.test.ts` fails if a retired domain comes
 * back.
 */

/** The product's site. The plugin registry and the upgrade page hang off it. */
export const SITE_URL = 'https://vellumcode.com';

/** The product's name — sent to OpenRouter in its attribution headers. */
export const APP_TITLE = 'Vellum Code';
