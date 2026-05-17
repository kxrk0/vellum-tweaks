import { BrowserWindow, ipcMain, shell } from 'electron';
import { randomBytes } from 'node:crypto';
import { IPC } from '@shared/ipc-channels';
import type { AccountInfo, LoginFlowEvent } from '@shared/types';
import { logger } from '../core/logger';
import {
  exchangeDeviceToken,
  getStatus,
  logoutLocal,
  manualCodeFromState,
  pollLoginState,
  siteAuthUrl,
  tryRefreshSession
} from '../account/api';

interface PendingHandoff {
  deviceToken: string;
  state: string;
  arrivedVia: 'protocol' | 'polling';
}

interface ActiveFlow {
  state: string;
  manualCode: string;
  pollTimer: ReturnType<typeof setInterval> | null;
  expiresAt: number;
  /** Set the moment we accept a deviceToken from any source. Stops the
   *  polling timer from grabbing a duplicate. */
  pending: PendingHandoff | null;
  cancelled: boolean;
}

let activeFlow: ActiveFlow | null = null;

function broadcastLoginEvent(event: LoginFlowEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(IPC.Account.OnLoginEvent, event);
  }
}

function broadcastStatus(account: AccountInfo | null): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(IPC.Account.OnStatusChange, account);
  }
}

function clearActiveFlow(): void {
  if (activeFlow?.pollTimer) clearInterval(activeFlow.pollTimer);
  activeFlow = null;
}

async function consumeDeviceToken(deviceToken: string): Promise<void> {
  // Surface a "verifying" beat so the renderer can pivot from the confirm
  // panel to a "lisans doğrulanıyor" indicator before the success screen lands.
  broadcastLoginEvent({ phase: 'verifying' });
  try {
    const account = await exchangeDeviceToken(deviceToken);
    broadcastLoginEvent({ phase: 'success' });
    broadcastStatus(account);
  } catch (err) {
    logger.error('Device token exchange failed:', err);
    broadcastLoginEvent({
      phase: 'error',
      message: 'Lisans doğrulanamadı. Lütfen tekrar dene.'
    });
  } finally {
    clearActiveFlow();
  }
}

/**
 * Park a freshly-arrived device token and surface a confirm prompt to the
 * user. The token is NOT exchanged with the server until the user explicitly
 * confirms — this protects against silent custom-protocol activations on
 * machines where Chrome's "always allow" was previously checked.
 */
function stashAndPromptConfirm(
  deviceToken: string,
  state: string,
  arrivedVia: 'protocol' | 'polling'
): void {
  if (!activeFlow) return;
  if (activeFlow.pending) return; // already prompted; ignore duplicates
  activeFlow.pending = { deviceToken, state, arrivedVia };
  // Keep the poll timer alive in case the user takes a while; we just won't
  // accept further hand-offs while a pending prompt is on screen.
  broadcastLoginEvent({ phase: 'confirming', arrivedVia });
}

/**
 * Called from the main process when a `vellum://` deep link is received
 * (either at first launch via argv, or via second-instance with the URL in
 * the launcher's argv).
 *
 * Strict guards:
 *   - There must be an active login flow that this user kicked off from
 *     inside the desktop app. URLs arriving without one are dropped.
 *   - The state in the URL must match the active flow's state exactly.
 *   - The token is parked into a confirm-pending slot rather than consumed
 *     immediately. The user must hit "Onayla" in the desktop UI.
 */
export async function handleProtocolUrl(rawUrl: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return;
  }
  if (parsed.protocol !== 'vellum:') return;

  const token = parsed.searchParams.get('token');
  const state = parsed.searchParams.get('state');
  if (!token || !state) {
    logger.warn('Dropped vellum:// URL — missing token or state');
    return;
  }
  if (!activeFlow) {
    logger.warn(
      'Dropped vellum:// URL — no active login flow (was the protocol triggered without a user-initiated login?)'
    );
    return;
  }
  if (state !== activeFlow.state) {
    logger.warn('Dropped vellum:// URL — state mismatch with active flow');
    return;
  }

  stashAndPromptConfirm(token, state, 'protocol');
}

async function startLogin(): Promise<{ state: string; manualCode: string }> {
  if (activeFlow) clearActiveFlow();
  const state = randomBytes(20).toString('hex');
  const manualCode = manualCodeFromState(state);
  const expiresAt = Date.now() + 5 * 60_000;

  const flow: ActiveFlow = {
    state,
    manualCode,
    pollTimer: null,
    expiresAt,
    pending: null,
    cancelled: false
  };
  activeFlow = flow;

  await shell.openExternal(siteAuthUrl(state));
  broadcastLoginEvent({ phase: 'opening', manualCode });

  setTimeout(() => {
    if (!activeFlow || activeFlow.state !== state) return;
    if (activeFlow.pending) return; // already at confirm step
    broadcastLoginEvent({ phase: 'waiting', manualCode });
  }, 600);

  flow.pollTimer = setInterval(async () => {
    if (!activeFlow || activeFlow.state !== state) return;
    if (activeFlow.pending) return; // user is mid-confirm; don't double up
    if (Date.now() > expiresAt) {
      broadcastLoginEvent({
        phase: 'error',
        message: 'Süre doldu. Tekrar dene.'
      });
      clearActiveFlow();
      return;
    }
    try {
      const r = await pollLoginState(state);
      if (r.status === 'ready' && r.deviceToken) {
        if (flow.cancelled) return;
        stashAndPromptConfirm(r.deviceToken, state, 'polling');
      } else if (r.status === 'expired') {
        broadcastLoginEvent({
          phase: 'error',
          message: 'Oturum süresi doldu. Tekrar dene.'
        });
        clearActiveFlow();
      }
    } catch (err) {
      logger.warn('License poll failed:', err);
    }
  }, 2000);

  return { state, manualCode };
}

function cancelLogin(): void {
  if (!activeFlow) return;
  activeFlow.cancelled = true;
  clearActiveFlow();
  broadcastLoginEvent({ phase: 'idle' });
}

async function confirmLogin(): Promise<{ ok: boolean; error?: string }> {
  if (!activeFlow?.pending) {
    return { ok: false, error: 'no_pending' };
  }
  const token = activeFlow.pending.deviceToken;
  // Mark consumed locally so a retry click doesn't fire twice.
  activeFlow.pending = null;
  if (activeFlow.pollTimer) {
    clearInterval(activeFlow.pollTimer);
    activeFlow.pollTimer = null;
  }
  await consumeDeviceToken(token);
  return { ok: true };
}

function declineLogin(): void {
  if (!activeFlow) return;
  // User said no — drop the parked token without exchanging it. The session
  // row on the server stays unconsumed; it will simply expire on its own.
  activeFlow.pending = null;
  cancelLogin();
}

export function registerAccountHandlers(): void {
  ipcMain.handle(IPC.Account.GetStatus, async () => {
    return getStatus();
  });

  ipcMain.handle(IPC.Account.StartLogin, async () => {
    return startLogin();
  });

  ipcMain.handle(IPC.Account.CancelLogin, async () => {
    cancelLogin();
  });

  ipcMain.handle(IPC.Account.ConfirmLogin, async () => {
    return confirmLogin();
  });

  ipcMain.handle(IPC.Account.DeclineLogin, async () => {
    declineLogin();
  });

  ipcMain.handle(IPC.Account.SubmitManualCode, async (_e, code: string) => {
    if (!activeFlow) {
      return { ok: false, error: 'no_active_flow' as const };
    }
    const expected = activeFlow.manualCode;
    if (typeof code !== 'string' || code.toUpperCase() !== expected) {
      return { ok: false, error: 'mismatch' as const };
    }
    return { ok: true as const };
  });

  ipcMain.handle(IPC.Account.Logout, async () => {
    await logoutLocal();
    broadcastStatus(null);
  });
}

/**
 * Refresh the persisted session at app boot. Called from main/index.ts after
 * the first window is created so the renderer can subscribe to status events.
 *
 * Two phases:
 *   1. Surface the cached account immediately. The renderer can pass the
 *      AuthGate without waiting for a network roundtrip.
 *   2. Hit /api/license/refresh in the background. Fresh tokens get
 *      broadcast; transient failures are silently retried with backoff so
 *      a slow network at boot doesn't kick the user out.
 */
export async function bootstrapAccount(): Promise<void> {
  try {
    const initial = await getStatus();
    if (initial) broadcastStatus(initial);
  } catch (err) {
    logger.warn('Account cache read failed:', err);
  }
  void refreshLoop(0);
}

let lastFreshRefreshAt = 0;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

const RETRY_DELAYS_MS = [5_000, 15_000, 45_000, 120_000, 300_000];

async function refreshLoop(attempt: number): Promise<void> {
  let scheduleRetry = false;
  try {
    const r = await tryRefreshSession();
    if (r.kind === 'fresh') {
      lastFreshRefreshAt = Date.now();
      broadcastStatus(r.account);
    } else if (r.kind === 'rejected') {
      // Server told us the refresh token is no good — local store has been
      // cleared by tryRefreshSession. Broadcast null so the AuthGate flips
      // to OnboardingScreen.
      broadcastStatus(null);
    } else if (r.kind === 'transient') {
      // Cached session still valid; UI stays signed in. Retry in a bit.
      scheduleRetry = true;
    }
    // 'no-session' → nothing to do, stay logged out.
  } catch (err) {
    logger.warn(`refreshLoop attempt ${attempt} threw:`, err);
    scheduleRetry = true;
  }

  if (scheduleRetry && attempt < RETRY_DELAYS_MS.length) {
    const delay = RETRY_DELAYS_MS[attempt] ?? 300_000;
    refreshTimer = setTimeout(() => void refreshLoop(attempt + 1), delay);
  }
}

/**
 * Trigger a fresh refresh attempt — used when the main window regains
 * focus, since "alt-tabbed back from another app" is a strong signal that
 * the user is here and probably has working network. Throttled so we
 * don't hammer the API on rapid focus changes.
 */
export function retryAccountRefreshOnFocus(): void {
  // If we successfully refreshed recently, don't bother.
  if (Date.now() - lastFreshRefreshAt < 60_000) return;
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
  void refreshLoop(0);
}
