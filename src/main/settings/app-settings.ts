import * as fs from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';
import type { AppSettings as SharedAppSettings, ProviderId } from '@shared/types';
import { announceConfigChange } from './config-change';
import { isReasoningEffort } from '@shared/reasoning-effort';

/**
 * Process-wide application settings persisted to userData. Designed for
 * preferences that must be available BEFORE app.whenReady() — most importantly
 * the hardware-acceleration switch, which Electron requires you to call from
 * `app.disableHardwareAcceleration()` before the GPU process boots.
 *
 * The synchronous loader is intentional: it runs at the very top of main, so
 * we read the file with `fs.readFileSync`. Failure modes (missing file,
 * malformed JSON, EPERM) all degrade silently to defaults — never block boot.
 */

// Re-export the shared type so existing imports keep working.
export type AppSettings = SharedAppSettings;

const DEFAULTS: AppSettings = {
  hardwareAcceleration: true,
  autoUpdate: true,
  lastProvider: null,
  lastModel: null,
  lastWorkspace: null,
  lastActiveChatId: null,
  anthropic1MContext: false,
};

const FILE_NAME = 'app-settings.json';

function settingsPath(): string {
  return path.join(app.getPath('userData'), FILE_NAME);
}

const VALID_PROVIDERS: ReadonlySet<ProviderId> = new Set([
  'anthropic',
  'openai',
  'google',
  'openrouter',
  'groq',
  'deepseek',
  'ollama',
] as const);

function sanitizeProvider(v: unknown): ProviderId | null {
  return typeof v === 'string' && VALID_PROVIDERS.has(v as ProviderId)
    ? (v as ProviderId)
    : null;
}

/** Synchronous read for use BEFORE whenReady(). Never throws. */
export function loadAppSettingsSync(): AppSettings {
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      hardwareAcceleration:
        typeof parsed.hardwareAcceleration === 'boolean'
          ? parsed.hardwareAcceleration
          : DEFAULTS.hardwareAcceleration,
      autoUpdate:
        typeof parsed.autoUpdate === 'boolean'
          ? parsed.autoUpdate
          : DEFAULTS.autoUpdate,
      lastProvider: sanitizeProvider(parsed.lastProvider),
      lastModel: typeof parsed.lastModel === 'string' ? parsed.lastModel : null,
      lastWorkspace:
        typeof parsed.lastWorkspace === 'string' ? parsed.lastWorkspace : null,
      lastActiveChatId:
        typeof parsed.lastActiveChatId === 'string' ? parsed.lastActiveChatId : null,
      anthropic1MContext:
        typeof parsed.anthropic1MContext === 'boolean'
          ? parsed.anthropic1MContext
          : DEFAULTS.anthropic1MContext,
      // Optional settings are read back verbatim. They used to be dropped
      // here, which meant the Get handler never reported them AND the next
      // saveAppSettings (which merges onto this result) erased them from the
      // file — a saved auto-context / failover / notification preference
      // silently reverted the next time any other setting changed.
      ...(typeof parsed.apiServerEnabled === 'boolean'
        ? { apiServerEnabled: parsed.apiServerEnabled }
        : {}),
      ...(typeof parsed.apiServerPort === 'number' ? { apiServerPort: parsed.apiServerPort } : {}),
      ...(sanitizeProvider(parsed.failoverProvider)
        ? { failoverProvider: sanitizeProvider(parsed.failoverProvider) }
        : {}),
      ...(typeof parsed.failoverModel === 'string' ? { failoverModel: parsed.failoverModel } : {}),
      ...(typeof parsed.autoContext === 'boolean' ? { autoContext: parsed.autoContext } : {}),
      ...(typeof parsed.osNotifications === 'boolean'
        ? { osNotifications: parsed.osNotifications }
        : {}),
      ...(isReasoningEffort(parsed.reasoningEffort) ? { reasoningEffort: parsed.reasoningEffort } : {}),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Persist settings. Returns the merged result. Never throws. */
export function saveAppSettings(patch: Partial<AppSettings>): AppSettings {
  const current = loadAppSettingsSync();
  const next: AppSettings = { ...current, ...patch };
  try {
    fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), 'utf-8');
  } catch {
    /* ignore — defaults will be used next boot */
    return next;
  }
  // Only a write that LANDED is a change to announce, and only a change
  // to a setting rather than to the session's own bookkeeping.
  announceConfigChange(current, next);
  return next;
}
