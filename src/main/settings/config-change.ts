/**
 * `ConfigChange` — the hook event for "the user changed a setting".
 *
 * `HookEvent` declares twenty-one events and `HooksTab` offers all of them;
 * this was the last one with a plumbing fix rather than a design problem, and
 * like the five before it a user who picked it wrote an automation that
 * silently never ran.
 *
 * `saveAppSettings` is the obvious place to hang it: nine call sites write the
 * settings file and every one goes through that function. What stops it from
 * being two lines there is that a write is not always a CHANGE and a key is
 * not always a SETTING.
 *
 *  - Four keys are session bookkeeping. `lastActiveChatId` is written on every
 *    chat switch, `lastWorkspace` on every folder change, `lastProvider` and
 *    `lastModel` whenever a model is picked. They exist so the app reopens
 *    where it was left, not to configure anything — announcing them would run
 *    a user's hook on every chat switch, which is the per-write wall a naive
 *    `FileChanged` would be, in a different coat.
 *  - A patch is MERGED onto the current file, so re-stating a value is an
 *    ordinary no-op write. Only a value that really moved is a change.
 *
 * That decision is the whole feature, so it lives here as a pure fold with its
 * own tests rather than inline in the writer, where it would have one caller
 * and no way to be asked a question.
 *
 * The CLI's own preferences (`~/.vellum/cli/prefs.json`, written by
 * `writePrefs`) do NOT announce. They have no bookkeeping keys, so the same
 * fold would be trivial there, but `vellum config` builds no hook manager and
 * the REPL's four `/theme`-style writers would each need one threaded in. That
 * is a decision left open, not an oversight.
 */

import type { AppSettings } from '@shared/types';

/** What this needs of a hook manager: to be able to announce a change. */
export interface ConfigHookTarget {
  fire(event: 'ConfigChange', payload: Record<string, unknown>): Promise<unknown>;
}

/**
 * Keys that record where the session WAS, not how the app is configured.
 *
 * Each is written by ordinary navigation: switching a chat, opening a folder,
 * picking a model. A hook that fired on these would fire many times an hour
 * and say nothing about configuration.
 */
const SESSION_KEYS: ReadonlySet<string> = new Set([
  'lastActiveChatId',
  'lastWorkspace',
  'lastProvider',
  'lastModel',
]);

export interface ConfigChange {
  key: string;
  value: unknown;
}

/**
 * The settings that really moved between two versions of the file.
 *
 * Compared by VALUE — `remoteRunners` is an array rebuilt on every edit, so
 * identity would report a change every time it is written back unchanged.
 * Keys are returned in a stable order so a payload is reproducible.
 */
export function configChanges(before: AppSettings, after: AppSettings): ConfigChange[] {
  const a0 = before as unknown as Record<string, unknown>;
  const b0 = after as unknown as Record<string, unknown>;
  const keys = new Set([...Object.keys(a0), ...Object.keys(b0)]);
  const out: ConfigChange[] = [];
  for (const key of [...keys].sort()) {
    if (SESSION_KEYS.has(key)) continue;
    const a = a0[key];
    const b = b0[key];
    if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) continue;
    out.push({ key, value: b ?? null });
  }
  return out;
}

let hooks: ConfigHookTarget | null = null;

/**
 * Attach the hook manager. Optional: with none attached the settings writer
 * behaves exactly as it did, which is what every other test of it relies on.
 */
export function setConfigHooks(target: ConfigHookTarget | null): void {
  hooks = target;
}

/**
 * Announce a settings write, if it changed a setting.
 *
 * `name` joins the changed keys because `HookManager.matches` regex-tests
 * `name` first, so a hook scoped to one setting is written the way a tool
 * matcher is. Values ride along: `AppSettings` deliberately holds no secrets
 * — a remote runner's bearer token lives in the SecretStore, and the settings
 * file says so in its own comment — so there is nothing here to withhold.
 */
export function announceConfigChange(before: AppSettings, after: AppSettings): void {
  const target = hooks;
  if (!target) return;
  const changes = configChanges(before, after);
  if (changes.length === 0) return;
  const changed: Record<string, unknown> = {};
  for (const c of changes) changed[c.key] = c.value;
  void Promise.resolve(
    target.fire('ConfigChange', {
      name: changes.map((c) => c.key).join(' '),
      keys: changes.map((c) => c.key),
      changed,
    })
  ).catch(() => {
    /* a user's automation failing is not the settings writer's problem */
  });
}
