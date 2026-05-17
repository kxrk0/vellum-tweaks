import RPC from 'discord-rpc';
import { logger } from '../core/logger';

/**
 * Discord Rich Presence integration.
 *
 * The desired effect: when a Boost & Play session is active, Discord
 * shows the user's status as
 *
 *     Oynuyor: Vellum Tweaks
 *     Boosting · Valorant
 *     13 tweak applied
 *
 * The "Oynuyor: Vellum Tweaks" line comes from the Discord application's
 * name (set in the Discord developer portal under our Application). The
 * "Boosting · Valorant" + "13 tweak applied" lines come from the
 * activity's `details` and `state` fields we populate per session.
 *
 * We use the Local IPC transport (named-pipe on Windows) so this works
 * out-of-the-box for any user with the Discord desktop client running —
 * no OAuth, no network calls.
 *
 * The CLIENT_ID below points to the Vellum Tweaks Discord application.
 * If you're forking this codebase: register your own application at
 * https://discord.com/developers/applications and replace the value.
 * The integration fails gracefully (just logs a warning) when:
 *   - Discord isn't running
 *   - The IPC pipe can't be opened
 *   - The CLIENT_ID isn't recognised by Discord
 */

// Replace with the Vellum Tweaks Discord Application ID once registered.
// Until then this is a placeholder and the RPC connect call will fail —
// silently, by design.
const CLIENT_ID = process.env.VELLUM_DISCORD_APP_ID ?? '1234567890123456789';

interface BoostActivityArgs {
  /** Display name of the game being boosted (shown in details line). */
  gameName: string;
  /** Number of tweaks applied for this boost (shown in state line). */
  tweakCount: number;
  /** Wall-clock when the boost started — Discord uses this for the
   *  "elapsed" timer that ticks up next to the activity. */
  startedAt: number;
  /** Asset key registered in the Discord developer portal for the large
   *  image (typically the V brand mark). When the asset doesn't exist,
   *  Discord just hides the image. */
  largeImage?: string;
  /** Tooltip on hover over the large image. */
  largeText?: string;
}

let client: RPC.Client | null = null;
let isReady = false;
let connectAttempted = false;
let pendingActivity: BoostActivityArgs | null = null;

async function tryConnect(): Promise<boolean> {
  if (isReady && client) return true;
  if (connectAttempted) return false;
  connectAttempted = true;

  try {
    const c = new RPC.Client({ transport: 'ipc' });
    c.on('ready', () => {
      isReady = true;
      logger.info(`Discord RPC: connected as ${c.user?.username ?? 'unknown'}`);
      // Drain any activity that arrived before the connection completed.
      if (pendingActivity) {
        const a = pendingActivity;
        pendingActivity = null;
        void applyActivity(a);
      }
    });
    await c.login({ clientId: CLIENT_ID });
    client = c;
    return true;
  } catch (err) {
    logger.info(
      `Discord RPC unavailable (Discord not running or app id not registered): ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    client = null;
    isReady = false;
    // Allow a retry next time the user toggles boost — connectAttempted is
    // reset by `disconnect()` and by an explicit reconnect.
    return false;
  }
}

async function applyActivity(args: BoostActivityArgs): Promise<void> {
  if (!client || !isReady) {
    pendingActivity = args;
    return;
  }
  try {
    await client.setActivity({
      details: `Boosting · ${args.gameName}`,
      state:
        args.tweakCount > 0
          ? `${args.tweakCount} tweak applied`
          : 'Booting performance',
      startTimestamp: Math.floor(args.startedAt / 1000),
      largeImageKey: args.largeImage ?? 'vellum_logo',
      largeImageText: args.largeText ?? 'Vellum Tweaks',
      smallImageKey: 'boost_indicator',
      smallImageText: 'Boost active',
      instance: false
    });
  } catch (err) {
    logger.warn('Discord setActivity failed:', err);
  }
}

/**
 * Public surface — boost.ts and the settings IPC layer call these.
 * Everything is fail-soft: if Discord isn't running, calls return
 * cleanly and don't propagate errors that would interrupt the boost
 * lifecycle.
 */

export async function setBoostActivity(args: BoostActivityArgs): Promise<void> {
  await tryConnect();
  await applyActivity(args);
}

export async function clearBoostActivity(): Promise<void> {
  pendingActivity = null;
  if (!client || !isReady) return;
  try {
    await client.clearActivity();
  } catch (err) {
    logger.warn('Discord clearActivity failed:', err);
  }
}

/**
 * Tear down the IPC connection. Used when the user disables Rich
 * Presence in settings — we want Discord to immediately reflect the
 * preference rather than wait for the next boost.
 */
export async function disconnect(): Promise<void> {
  pendingActivity = null;
  isReady = false;
  connectAttempted = false;
  if (!client) return;
  try {
    await client.destroy();
  } catch {
    /* swallow — likely already disconnected */
  }
  client = null;
}

export function isDiscordConnected(): boolean {
  return isReady;
}
