# True Stretch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-game True Stretch toggle to Boost & Play that flips NVIDIA's GPU scaling policy to Full-Screen during the game session and restores the previous policy on game exit.

**Architecture:** Reuses existing tweak-revert orchestration in `src/main/games/boost.ts`. New helpers under `src/main/nvidia/scaling.ts` (registry write) and `src/main/system/gpu-vendor.ts` (vendor detect). Per-game preferences persisted to `userData/game-prefs.json` (parallel to existing `userData/covers/`). Renderer adds a toggle row to `GameDetailModal`, gated on `SystemInfo.gpuVendor === 'nvidia'`.

**Tech Stack:** Electron + electron-vite + TypeScript strict + Zustand. PowerShell-driven registry I/O via the existing `runPowerShell` helper. No new runtime deps.

---

## File Structure

**New files**
- `src/main/system/gpu-vendor.ts` — GPU vendor detection (one cached call)
- `src/main/nvidia/scaling.ts` — registry read/write helpers + snapshot type
- `src/main/games/prefs.ts` — per-profile preference persistence

**Modified files**
- `src/shared/types.ts` — `SystemInfo.gpuVendor` + `GamePrefs` type
- `src/shared/ipc-channels.ts` — `Games.SetTrueStretch`, `Games.ListPrefs`
- `src/main/ipc/system.ts` — populate `gpuVendor` in `getInfo`
- `src/main/ipc/games.ts` — register `SetTrueStretch` + `ListPrefs` handlers
- `src/main/games/boost.ts` — apply scaling at boost-start, snapshot to disk, restore on exit / cancel / orphan-recovery
- `src/main/index.ts` — call orphan-recovery on app ready
- `src/preload/index.ts` — expose `games.setTrueStretch` + `games.listPrefs`
- `src/renderer/src/stores/games.ts` — `prefsByProfile` map + `setTrueStretch` action + load on init
- `src/renderer/src/components/games/GameDetailModal.tsx` — True Stretch toggle row (conditional)

---

## Task 1: Add `gpuVendor` + `GamePrefs` shared types

**Files:**
- Modify: `src/shared/types.ts`

- [ ] **Step 1: Edit `src/shared/types.ts` — add `gpuVendor` to `SystemInfo`**

Find the existing `SystemInfo` interface (around line 53) and replace it:

```ts
export interface SystemInfo {
  cpuModel: string;
  totalMemoryGb: number;
  gpu: string;
  windowsVersion: string;
  uptimeSeconds: number;
  isAdministrator: boolean;
  appVersion: string;
  /** Coarse GPU vendor classification used to gate vendor-specific
   *  features (e.g. NVIDIA-only True Stretch). */
  gpuVendor: 'nvidia' | 'amd' | 'intel' | 'other';
}
```

- [ ] **Step 2: Add `GamePrefs` interface to the same file**

Append at the bottom of `src/shared/types.ts`, before the final newline:

```ts
/**
 * Per-game user preferences persisted independently of the static
 * GameProfile catalog. Map keyed by GameProfile.id.
 */
export interface GamePrefs {
  /** When true, Boost & Play sets NVIDIA scaling to Full-Screen for the
   *  duration of this game's session. NVIDIA-only; ignored on AMD/Intel. */
  trueStretch?: boolean;
}
```

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: PASS (TS will flag `getInfo` callers in main not yet returning `gpuVendor` — fix in Task 3, so for this step's typecheck-only goal, allow ts to fail at the `system.ts` populate site if it does, the next task fixes it).

If `system.ts` errors here, stop and proceed to Task 2 + 3 before re-running. The strict path is to do Task 2 (gpu-vendor module) and Task 3 (use it) before re-typechecking — bundle this commit with Task 3.

- [ ] **Step 4: Commit (deferred — bundle with Task 3)**

Don't commit yet. The type addition without the producer site causes typecheck noise. Continue to Task 2 first.

---

## Task 2: GPU vendor detection module

**Files:**
- Create: `src/main/system/gpu-vendor.ts`

- [ ] **Step 1: Create `src/main/system/gpu-vendor.ts`**

```ts
import { runPowerShell } from '../core/powershell';
import type { SystemInfo } from '@shared/types';
import { logger } from '../core/logger';

type Vendor = SystemInfo['gpuVendor'];

let cached: Vendor | null = null;

/**
 * Classify the active GPU(s) by name string. Hybrid laptops can have
 * both Intel and NVIDIA — we prefer NVIDIA since that's what the user
 * cares about for True Stretch and other vendor-gated features.
 *
 * Result is cached for the lifetime of the main process. GPU vendor
 * doesn't change without a reboot.
 */
export async function detectGpuVendor(): Promise<Vendor> {
  if (cached !== null) return cached;
  const r = await runPowerShell(
    `(Get-CimInstance Win32_VideoController).Name -join ';'`,
    { timeoutMs: 8_000 }
  );
  if (!r.ok) {
    logger.warn('GPU vendor detection failed:', r.stderr);
    cached = 'other';
    return cached;
  }
  const names = r.stdout.toLowerCase();
  // Order matters — NVIDIA wins on hybrid systems.
  if (/(nvidia|geforce|rtx|gtx|quadro)/.test(names)) cached = 'nvidia';
  else if (/(amd|radeon|\brx \d|\brx\d)/.test(names)) cached = 'amd';
  else if (/(intel|iris|uhd graphics|hd graphics)/.test(names)) cached = 'intel';
  else cached = 'other';
  logger.info(`GPU vendor detected: ${cached} (raw: ${names.trim()})`);
  return cached;
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: this file compiles cleanly. The shared type addition from Task 1 is referenced.

- [ ] **Step 3: Don't commit yet — bundle with Task 3.**

---

## Task 3: Wire `gpuVendor` into `system.getInfo`

**Files:**
- Modify: `src/main/ipc/system.ts`

- [ ] **Step 1: Read the current `system.ts` to find the `GetInfo` handler**

Run: `Read src/main/ipc/system.ts`
Locate where `SystemInfo` object is constructed and returned by `IPC.System.GetInfo`. The usual shape is `{ cpuModel, totalMemoryGb, gpu, windowsVersion, uptimeSeconds, isAdministrator, appVersion }`.

- [ ] **Step 2: Add the `gpuVendor` field**

Edit `src/main/ipc/system.ts`. At the top, add the import:

```ts
import { detectGpuVendor } from '../system/gpu-vendor';
```

Inside the `IPC.System.GetInfo` handler (which builds the `SystemInfo` object), make it `async` if not already, and add the new field:

```ts
ipcMain.handle(IPC.System.GetInfo, async (): Promise<SystemInfo> => {
  // ...existing field gathering...
  const gpuVendor = await detectGpuVendor();
  return {
    cpuModel,
    totalMemoryGb,
    gpu,
    windowsVersion,
    uptimeSeconds,
    isAdministrator,
    appVersion,
    gpuVendor
  };
});
```

(If `getInfo` already does parallel awaits with `Promise.all`, splice `detectGpuVendor()` into that promise array and destructure into `gpuVendor`. Keep the parallelism.)

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: PASS — `gpuVendor` now produced everywhere `SystemInfo` is consumed.

- [ ] **Step 4: Manual smoke**

Run: `npm run dev`
Open DevTools console in the renderer. Run:
```js
window.api.system.getInfo().then(console.log)
```
Expected: object includes `gpuVendor: 'nvidia'` (on NVIDIA box), `'amd'`, `'intel'`, or `'other'`.

- [ ] **Step 5: Commit Tasks 1+2+3**

```bash
git add src/shared/types.ts src/main/system/gpu-vendor.ts src/main/ipc/system.ts
git commit -m "feat(system): detect GPU vendor and expose via getInfo"
```

---

## Task 4: Per-game preferences disk persistence

**Files:**
- Create: `src/main/games/prefs.ts`

- [ ] **Step 1: Create `src/main/games/prefs.ts`**

```ts
import { app } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { GamePrefs } from '@shared/types';
import { logger } from '../core/logger';

type PrefsMap = Record<string, GamePrefs>;

function filePath(): string {
  return path.join(app.getPath('userData'), 'game-prefs.json');
}

let memCache: PrefsMap | null = null;

/**
 * Read the on-disk preferences. Result is memoised for the process
 * lifetime; mutate via `setTrueStretch` to keep the cache in sync.
 */
export async function readAllPrefs(): Promise<PrefsMap> {
  if (memCache) return memCache;
  try {
    const raw = await fs.readFile(filePath(), 'utf-8');
    const parsed = JSON.parse(raw);
    memCache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('game-prefs read failed; starting fresh:', err);
    }
    memCache = {};
  }
  return memCache;
}

async function writeAllPrefs(next: PrefsMap): Promise<void> {
  memCache = next;
  await fs.mkdir(path.dirname(filePath()), { recursive: true });
  await fs.writeFile(filePath(), JSON.stringify(next, null, 2), 'utf-8');
}

export async function getPref(profileId: string): Promise<GamePrefs> {
  const all = await readAllPrefs();
  return all[profileId] ?? {};
}

export async function setTrueStretch(
  profileId: string,
  on: boolean
): Promise<GamePrefs> {
  const all = await readAllPrefs();
  const current = all[profileId] ?? {};
  // Prune the field when turning off so the file stays clean.
  const next: GamePrefs = on
    ? { ...current, trueStretch: true }
    : Object.fromEntries(
        Object.entries(current).filter(([k]) => k !== 'trueStretch')
      ) as GamePrefs;
  const map: PrefsMap = { ...all, [profileId]: next };
  // Drop empty entries entirely.
  if (Object.keys(next).length === 0) delete map[profileId];
  await writeAllPrefs(map);
  return next;
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/main/games/prefs.ts
git commit -m "feat(games): on-disk per-profile prefs map (game-prefs.json)"
```

---

## Task 5: NVIDIA scaling registry helpers

**Files:**
- Create: `src/main/nvidia/scaling.ts`

- [ ] **Step 1: Create `src/main/nvidia/scaling.ts`**

```ts
import { runPowerShell } from '../core/powershell';
import { logger } from '../core/logger';

/**
 * Per-monitor scaling values captured before we override them. The map
 * key is the registry subkey name under
 *   HKLM\SYSTEM\CurrentControlSet\Services\nvlddmkm\State\DisplaySettings
 * and the value pair is whatever the driver had set — null if the value
 * was not present and should be removed on revert (rather than restored
 * to a default).
 */
export interface ScalingSnapshot {
  monitors: Record<
    string,
    { Scaling: number | null; ScalingMode: number | null }
  >;
}

const NVLDDMKM_STATE =
  "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\nvlddmkm\\State\\DisplaySettings";

/**
 * Read the current scaling values for every NVIDIA-attached display.
 * Returns an empty `monitors` map if the path doesn't exist (no NVIDIA
 * driver, or driver path changed) — callers must treat that as "skip".
 */
export async function readScalingSnapshot(): Promise<ScalingSnapshot> {
  const ps = `
    $base = '${NVLDDMKM_STATE}'
    if (-not (Test-Path $base)) { '{}' ; return }
    $out = @{}
    Get-ChildItem $base -ErrorAction SilentlyContinue | ForEach-Object {
      $p = Get-ItemProperty -Path $_.PSPath -ErrorAction SilentlyContinue
      $entry = @{
        Scaling     = if ($null -ne $p.Scaling)     { [int]$p.Scaling }     else { $null }
        ScalingMode = if ($null -ne $p.ScalingMode) { [int]$p.ScalingMode } else { $null }
      }
      $out[$_.PSChildName] = $entry
    }
    $out | ConvertTo-Json -Compress -Depth 4
  `;
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) {
    logger.warn('NVIDIA scaling snapshot read failed:', r.stderr);
    return { monitors: {} };
  }
  const text = r.stdout.trim();
  if (!text || text === '{}') return { monitors: {} };
  try {
    const parsed = JSON.parse(text) as Record<
      string,
      { Scaling: number | null; ScalingMode: number | null }
    >;
    return { monitors: parsed };
  } catch (err) {
    logger.warn('NVIDIA scaling snapshot parse failed:', err);
    return { monitors: {} };
  }
}

/**
 * Write Scaling=2 (Full-Screen) + ScalingMode=1 (GPU) to every monitor
 * subkey that currently exists. Returns the count of monitors written
 * for log/UI purposes.
 */
export async function applyFullScreenScaling(): Promise<{
  ok: boolean;
  affected: number;
  error?: string;
}> {
  const ps = `
    $base = '${NVLDDMKM_STATE}'
    if (-not (Test-Path $base)) { 'OK 0' ; return }
    $count = 0
    Get-ChildItem $base -ErrorAction SilentlyContinue | ForEach-Object {
      try {
        Set-ItemProperty -Path $_.PSPath -Name 'Scaling'     -Type DWord -Value 2 -ErrorAction Stop
        Set-ItemProperty -Path $_.PSPath -Name 'ScalingMode' -Type DWord -Value 1 -ErrorAction Stop
        $count++
      } catch {}
    }
    "OK $count"
  `;
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) {
    return { ok: false, affected: 0, error: r.stderr || r.stdout };
  }
  const m = r.stdout.match(/OK\s+(\d+)/);
  const n = m ? Number(m[1]) : 0;
  return { ok: true, affected: n };
}

/**
 * Restore each monitor's Scaling + ScalingMode to the snapshotted value.
 * If the snapshot recorded a value of `null`, the override is removed
 * rather than written so the registry returns to its pre-Vellum state.
 */
export async function restoreScaling(
  snapshot: ScalingSnapshot
): Promise<{ ok: boolean; error?: string }> {
  const entries = Object.entries(snapshot.monitors);
  if (entries.length === 0) return { ok: true };

  // Build a sequence of Set/Remove operations as a single PowerShell call.
  const ops: string[] = [];
  for (const [child, vals] of entries) {
    const path = `'${NVLDDMKM_STATE}\\${child}'`;
    if (vals.Scaling === null) {
      ops.push(
        `try { Remove-ItemProperty -Path ${path} -Name 'Scaling' -ErrorAction SilentlyContinue } catch {}`
      );
    } else {
      ops.push(
        `try { Set-ItemProperty -Path ${path} -Name 'Scaling' -Type DWord -Value ${vals.Scaling} -ErrorAction Stop } catch {}`
      );
    }
    if (vals.ScalingMode === null) {
      ops.push(
        `try { Remove-ItemProperty -Path ${path} -Name 'ScalingMode' -ErrorAction SilentlyContinue } catch {}`
      );
    } else {
      ops.push(
        `try { Set-ItemProperty -Path ${path} -Name 'ScalingMode' -Type DWord -Value ${vals.ScalingMode} -ErrorAction Stop } catch {}`
      );
    }
  }
  const ps = ops.join('\n') + "\n'OK'";
  const r = await runPowerShell(ps, { timeoutMs: 10_000 });
  if (!r.ok) {
    return { ok: false, error: r.stderr || r.stdout };
  }
  return { ok: true };
}
```

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/main/nvidia/scaling.ts
git commit -m "feat(nvidia): scaling snapshot + apply Full-Screen + restore helpers"
```

---

## Task 6: IPC channels for prefs

**Files:**
- Modify: `src/shared/ipc-channels.ts`
- Modify: `src/main/ipc/games.ts`
- Modify: `src/preload/index.ts`

- [ ] **Step 1: Add channel names**

Edit `src/shared/ipc-channels.ts` — inside the `Games` namespace, after `ListCovers`:

```ts
  Games: {
    // ...existing entries...
    ListCovers: 'games:list-covers',
    ListPrefs: 'games:list-prefs',
    SetTrueStretch: 'games:set-true-stretch',
    // ...
  },
```

- [ ] **Step 2: Register handlers in `src/main/ipc/games.ts`**

Add the import at the top:

```ts
import { readAllPrefs, setTrueStretch } from '../games/prefs';
```

Inside `registerGamesHandlers`, after the `Games.ListCovers` registration block, append:

```ts
  ipcMain.handle(
    IPC.Games.ListPrefs,
    async (): Promise<Record<string, GamePrefs>> => {
      return readAllPrefs();
    }
  );

  ipcMain.handle(
    IPC.Games.SetTrueStretch,
    async (
      _e,
      args: { profileId: string; on: boolean }
    ): Promise<{ ok: true; prefs: GamePrefs } | { ok: false; error: string }> => {
      if (!findProfileById(args.profileId)) {
        return { ok: false, error: 'profile_not_found' };
      }
      const prefs = await setTrueStretch(args.profileId, args.on);
      return { ok: true, prefs };
    }
  );
```

Add the `GamePrefs` import at the top of `src/main/ipc/games.ts`:

```ts
import type { GamePrefs } from '@shared/types';
```

- [ ] **Step 3: Expose in preload**

Edit `src/preload/index.ts` — find the `games` object. After `listCovers`:

```ts
  games: {
    // ...existing entries...
    listCovers: (): Promise<Record<string, string>> =>
      ipcRenderer.invoke(IPC.Games.ListCovers),
    listPrefs: (): Promise<Record<string, GamePrefs>> =>
      ipcRenderer.invoke(IPC.Games.ListPrefs),
    setTrueStretch: (
      args: { profileId: string; on: boolean }
    ): Promise<
      { ok: true; prefs: GamePrefs } | { ok: false; error: string }
    > => ipcRenderer.invoke(IPC.Games.SetTrueStretch, args),
    // ...
  },
```

Make sure `GamePrefs` is in the import list at the top of `src/preload/index.ts`:

```ts
import type {
  // ...existing...
  GamePrefs,
  // ...
} from '@shared/types';
```

- [ ] **Step 4: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/ipc-channels.ts src/main/ipc/games.ts src/preload/index.ts
git commit -m "feat(ipc): games.listPrefs + games.setTrueStretch channels"
```

---

## Task 7: Renderer games store — prefs map + setTrueStretch action

**Files:**
- Modify: `src/renderer/src/stores/games.ts`

- [ ] **Step 1: Add prefs map + action to the store**

Edit `src/renderer/src/stores/games.ts`. Update the imports:

```ts
import type {
  BoostProgressEvent,
  DetectedGame,
  GamePrefs,
  GameProfile
} from '@shared/types';
```

Add `prefsByProfile` to the `GamesStore` interface (place it after `customCovers`):

```ts
interface GamesStore {
  // ...existing fields...
  customCovers: Record<string, string>;
  /** profileId → GamePrefs. Populated on first refresh. */
  prefsByProfile: Record<string, GamePrefs>;

  loadProfiles: () => Promise<void>;
  refreshDetected: (force?: boolean) => Promise<void>;
  loadCovers: () => Promise<void>;
  /** Load all per-profile prefs from disk. Cheap; called once at boot. */
  loadPrefs: () => Promise<void>;
  setCover: (profileId: string, sourcePath: string) => Promise<boolean>;
  removeCover: (profileId: string) => Promise<void>;
  setTrueStretch: (profileId: string, on: boolean) => Promise<boolean>;
  applyBoostEvent: (e: BoostProgressEvent) => void;
  resetBoost: () => void;
}
```

In the `create()` body, default `prefsByProfile: {}`. Then append the new actions before `applyBoostEvent`:

```ts
  prefsByProfile: {},

  loadPrefs: async () => {
    const prefsByProfile = await window.api.games.listPrefs();
    set({ prefsByProfile });
  },

  setTrueStretch: async (profileId, on) => {
    const r = await window.api.games.setTrueStretch({ profileId, on });
    if (!r.ok) return false;
    set((s) => ({
      prefsByProfile: {
        ...s.prefsByProfile,
        [profileId]: r.prefs
      }
    }));
    return true;
  },
```

- [ ] **Step 2: Wire `loadPrefs` into Gaming page bootstrap**

Edit `src/renderer/src/pages/Gaming.tsx`. Find the existing `useEffect` block that calls `loadProfiles`/`refreshDetected`/`loadCovers`. Add `loadPrefs` next to those:

```tsx
  const loadPrefs = useGames((s) => s.loadPrefs);
  // ...
  useEffect(() => {
    if (profiles.length === 0) void loadProfiles();
    if (!hydrated) void refreshDetected(false);
    if (!tweaks.loaded) void tweaks.load();
    void loadCovers();
    void loadPrefs();
  }, [profiles.length, hydrated, loadProfiles, refreshDetected, loadCovers, loadPrefs, tweaks]);
```

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/renderer/src/stores/games.ts src/renderer/src/pages/Gaming.tsx
git commit -m "feat(games): prefsByProfile store + setTrueStretch action"
```

---

## Task 8: GameDetailModal — True Stretch toggle row

**Files:**
- Modify: `src/renderer/src/components/games/GameDetailModal.tsx`

- [ ] **Step 1: Read the modal to find the footer block**

Run: `Read src/renderer/src/components/games/GameDetailModal.tsx`
Locate the `<label>` containing the `sessionOnly` checkbox in the footer (~line 251).

- [ ] **Step 2: Add SystemInfo + prefs reads**

Edit `src/renderer/src/components/games/GameDetailModal.tsx`. Add to the imports:

```tsx
import { Maximize2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SystemInfo } from '@shared/types';
```

Inside the component, after the existing hooks, fetch the system info once:

```tsx
  const prefs = useGames((s) => s.prefsByProfile[profile.id] ?? {});
  const setTrueStretch = useGames((s) => s.setTrueStretch);
  const [gpuVendor, setGpuVendor] = useState<SystemInfo['gpuVendor'] | null>(null);

  useEffect(() => {
    let live = true;
    window.api.system.getInfo().then((info) => {
      if (!live) return;
      setGpuVendor(info.gpuVendor);
    }).catch(() => undefined);
    return () => { live = false };
  }, []);

  const showTrueStretch = gpuVendor === 'nvidia';
```

- [ ] **Step 3: Add the toggle row inside the modal body**

Inside the existing `<div className="grid max-h-[60vh] grid-cols-1 ...">` block (the section that contains "Uygulanacak tweak'ler" and "İdeal oyun-içi ayarlar"), add a new full-width row above the two-column grid OR below it. The cleanest placement is a separate `<section>` between the cover strip and the two-column grid. Add it right before the `<div className="grid max-h-[60vh] ...">`:

```tsx
        {/* True Stretch row — NVIDIA-only */}
        {showTrueStretch && (
          <section
            className="mx-6 mb-2 flex items-center gap-3 rounded-xl border px-3 py-3"
            style={{
              borderColor: 'var(--border-subtle)',
              background:
                'linear-gradient(180deg, rgba(31,21,38,0.4) 0%, rgba(20,14,26,0.85) 100%)'
            }}
          >
            <div
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg"
              style={{
                background:
                  'linear-gradient(135deg, rgba(180,122,217,0.18), rgba(201,160,99,0.12))',
                border: '1px solid rgba(180,122,217,0.3)',
                color: 'var(--accent-soft)'
              }}
            >
              <Maximize2 className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-display text-[13px] font-semibold tracking-[-0.005em] text-text-primary">
                True Stretch
              </div>
              <div className="mt-0.5 text-[11.5px] leading-[1.45] text-text-secondary">
                4:3 oyunlar tüm panele yay&#x131;l&#x131;r. Boost &amp; Play s&#x131;ras&#x131;nda
                NVIDIA scaling Full-Screen&#x2019;e al&#x131;n&#x131;r, oyun ç&#x131;k&#x131;nca eski haline döner.
              </div>
            </div>
            <input
              type="checkbox"
              checked={prefs.trueStretch === true}
              onChange={async (e) => {
                const ok = await setTrueStretch(profile.id, e.target.checked);
                if (!ok) toast.error('True Stretch tercihi kaydedilemedi');
              }}
              className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              aria-label="True Stretch"
            />
          </section>
        )}
```

For non-NVIDIA users, add a single muted footer line under the existing footer (where the Boost & Play CTA lives), only visible when `gpuVendor && gpuVendor !== 'nvidia'`:

```tsx
        {gpuVendor && gpuVendor !== 'nvidia' && (
          <div className="border-t border-border-subtle px-6 py-2 text-center font-mono text-[10px] uppercase tracking-[0.18em] text-text-muted">
            True Stretch · AMD ve Intel desteği yakında
          </div>
        )}
```

Place this hint immediately above the closing `</DialogContent>` so it sits below the boost footer.

- [ ] **Step 4: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Manual smoke (NVIDIA box)**

Run: `npm run dev`
Open Gaming page → click any game card → modal opens.
Expected: True Stretch row visible between cover strip and tweak/settings columns. Toggle persists across modal close/reopen (because Zustand keeps `prefsByProfile` in memory and the disk file is updated). Inspecting `%APPDATA%\vellum-tweaks\game-prefs.json` shows the new entry.

On a non-NVIDIA box: row is hidden, footer hint visible.

- [ ] **Step 6: Commit**

```bash
git add src/renderer/src/components/games/GameDetailModal.tsx
git commit -m "feat(games): True Stretch toggle row in GameDetailModal (NVIDIA only)"
```

---

## Task 9: Boost flow integration — apply + revert + persist snapshot

**Files:**
- Modify: `src/main/games/boost.ts`

- [ ] **Step 1: Read `src/main/games/boost.ts`**

Re-read the file to ground the patch in current line numbers.

- [ ] **Step 2: Add imports + helpers at the top**

Edit `src/main/games/boost.ts`. Add to imports:

```ts
import { promises as fs } from 'node:fs';
import { app } from 'electron';
import { getPref } from './prefs';
import { detectGpuVendor } from '../system/gpu-vendor';
import {
  readScalingSnapshot,
  applyFullScreenScaling,
  restoreScaling,
  type ScalingSnapshot
} from '../nvidia/scaling';
```

Above the `ActiveBoost` interface, add the snapshot file helpers:

```ts
function snapshotPath(): string {
  return path.join(app.getPath('userData'), 'nvidia-scaling-pending.json');
}

async function writeSnapshotFile(snap: ScalingSnapshot): Promise<void> {
  await fs.mkdir(path.dirname(snapshotPath()), { recursive: true });
  await fs.writeFile(snapshotPath(), JSON.stringify(snap), 'utf-8');
}

async function readSnapshotFile(): Promise<ScalingSnapshot | null> {
  try {
    const raw = await fs.readFile(snapshotPath(), 'utf-8');
    return JSON.parse(raw) as ScalingSnapshot;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn('scaling snapshot read failed:', err);
    }
    return null;
  }
}

async function deleteSnapshotFile(): Promise<void> {
  try {
    await fs.unlink(snapshotPath());
  } catch {
    /* missing file is fine */
  }
}
```

Extend `ActiveBoost` with a True Stretch flag (purely for instrumentation; the snapshot file is the source of truth):

```ts
interface ActiveBoost {
  // ...existing fields...
  appeared: boolean;
  trueStretchActive: boolean;
}
```

Initialize `trueStretchActive: false` in the `active = { ... }` literal.

- [ ] **Step 3: Apply scaling at boost start**

Inside `boostAndPlay`, AFTER `active` is set and BEFORE the `broadcastProgress({ phase: 'starting', ... })` line, add:

```ts
  // True Stretch — apply NVIDIA scaling override before tweak chain.
  // Snapshot goes to disk so an app crash doesn't leave the user stuck
  // in stretched state forever.
  try {
    if (sessionOnly) {
      const vendor = await detectGpuVendor();
      const wantsStretch = (await getPref(profile.id)).trueStretch === true;
      if (vendor === 'nvidia' && wantsStretch) {
        const snap = await readScalingSnapshot();
        if (Object.keys(snap.monitors).length > 0) {
          await writeSnapshotFile(snap);
          const r = await applyFullScreenScaling();
          if (r.ok && r.affected > 0) {
            active.trueStretchActive = true;
            logger.info(`True Stretch applied to ${r.affected} monitor(s)`);
          } else {
            logger.warn('True Stretch apply failed:', r.error);
            await deleteSnapshotFile();
          }
        }
      }
    }
  } catch (err) {
    logger.warn('True Stretch apply threw:', err);
    await deleteSnapshotFile();
  }
```

- [ ] **Step 4: Restore scaling on revert**

Locate the `revertAppliedTweaks` function. Add a sibling helper that handles scaling restoration:

```ts
async function revertTrueStretchIfActive(): Promise<void> {
  const snap = await readSnapshotFile();
  if (!snap) return;
  const r = await restoreScaling(snap);
  if (!r.ok) {
    logger.warn('True Stretch restore failed:', r.error);
  } else {
    logger.info('True Stretch restored');
  }
  await deleteSnapshotFile();
}
```

Call this helper everywhere `revertAppliedTweaks` is currently called for cleanup:

1. After the `idsToRevert` revert in the watcher's `setInterval` (right after `await revertAppliedTweaks(idsToRevert)`):
   ```ts
   await revertTrueStretchIfActive();
   ```
2. In the launch-failure path (right after `await revertAppliedTweaks(active.appliedTweakIds)`):
   ```ts
   await revertTrueStretchIfActive();
   ```
3. In `cancelBoost`:
   ```ts
   void revertAppliedTweaks(ids).then(async (n) => {
     await revertTrueStretchIfActive();
     broadcastExit({ reason: 'normal', revertedCount: n });
   });
   ```

- [ ] **Step 5: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Manual smoke**

Run: `npm run dev` on an NVIDIA box.
Open Gaming → CS2 (or any game) detail modal → toggle True Stretch ON → Boost & Play → game launches.
While game is running, open `regedit` and inspect any subkey under
`HKLM\SYSTEM\CurrentControlSet\Services\nvlddmkm\State\DisplaySettings`:
expect `Scaling = 2`, `ScalingMode = 1`.
Quit game; wait 10s.
Re-inspect the same key: values should be back to whatever they were before (or absent if they were absent originally).
Inspect `%APPDATA%\vellum-tweaks\nvidia-scaling-pending.json`: should be deleted.

- [ ] **Step 7: Commit**

```bash
git add src/main/games/boost.ts
git commit -m "feat(boost): apply True Stretch at boost-start, revert on game exit"
```

---

## Task 10: Orphan snapshot recovery on app boot

**Files:**
- Modify: `src/main/index.ts`
- Modify: `src/main/games/boost.ts` (export the recovery helper)

- [ ] **Step 1: Export the recovery helper**

Edit `src/main/games/boost.ts`. Add a new exported function near the bottom:

```ts
/**
 * If Vellum was killed mid-game, the scaling snapshot file may still
 * exist on disk. On next boot, restore from it so the user isn't stuck
 * in Full-Screen scaling forever.
 */
export async function recoverPendingScalingSnapshot(): Promise<void> {
  const snap = await readSnapshotFile();
  if (!snap) return;
  logger.info('Found orphan scaling snapshot — restoring');
  await restoreScaling(snap);
  await deleteSnapshotFile();
}
```

- [ ] **Step 2: Wire it into app boot**

Edit `src/main/index.ts`. Import the helper:

```ts
import { recoverPendingScalingSnapshot } from './games/boost';
```

Inside the `app.whenReady().then(() => { ... })` block, after the registration calls and before/after `bootstrapAccount`, add:

```ts
    void recoverPendingScalingSnapshot();
```

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 4: Manual smoke (orphan recovery)**

Run: `npm run dev` on an NVIDIA box.
Toggle True Stretch ON for a game → Boost & Play → game launches.
While game is running: KILL Vellum from Task Manager (don't quit gracefully).
Inspect `nvidia-scaling-pending.json` — exists.
Quit the game.
Restart Vellum: `npm run dev`.
Within ~1 second of app ready, inspect `nvidia-scaling-pending.json` — should be deleted.
Inspect any monitor's nvlddmkm subkey: scaling values restored to pre-True-Stretch state.

- [ ] **Step 5: Commit**

```bash
git add src/main/games/boost.ts src/main/index.ts
git commit -m "feat(boost): orphan scaling snapshot recovery on app boot"
```

---

## Task 11: Manual end-to-end verification + ship v0.15.0

**Files:**
- Create: `release-notes.md`

- [ ] **Step 1: Run typecheck end-to-end**

Run: `npm run typecheck`
Expected: PASS clean.

- [ ] **Step 2: Manual end-to-end happy path (NVIDIA)**

1. Set CS2 (or test game) launch resolution to 1024×768 in its config.
2. Open Vellum → Gaming → CS2 → enable True Stretch.
3. Boost & Play with `sessionOnly: true`.
4. Confirm: image fills full panel, no black bars.
5. Quit game.
6. Confirm: NVIDIA Control Panel → Scaling reverts to "Aspect Ratio".

- [ ] **Step 3: Manual edge cases**

1. Toggle True Stretch ON, then OFF, before any boost — confirm `game-prefs.json` reflects the latest state.
2. Boost without True Stretch — confirm registry untouched.
3. AMD/Intel system — confirm True Stretch row hidden, footer hint visible.
4. UAC denial: launch Vellum without admin — Boost still runs, scaling apply skipped silently with toast.

- [ ] **Step 4: Write `release-notes.md`**

Create `release-notes.md` at the project root:

```markdown
# True Stretch — NVIDIA scaling override in Boost & Play

Per-game True Stretch toggle in `GameDetailModal`. When ON and the host has an NVIDIA GPU, Boost & Play snapshots the current scaling registry, sets Full-Screen + GPU scaling on every NVIDIA-attached monitor, then restores on game exit. AMD/Intel users see a "support coming" hint.

## Yeni özellik

- **True Stretch toggle** her oyun kartının GameDetailModal’ında. Sadece NVIDIA sistemlerde gözüküyor.
- Boost & Play başlarken `Scaling=2` (Full-Screen) ve `ScalingMode=1` (GPU) şu yola yazılıyor: `HKLM\\SYSTEM\\CurrentControlSet\\Services\\nvlddmkm\\State\\DisplaySettings\\<MonitorKey>`.
- Oyun çıkışında kaydedilen snapshot ile geri yükleniyor.
- Mid-session crash recovery: Vellum bir sonraki başlangıçta orphan snapshot’ı algılayıp geri alıyor.

## Mimari

- `src/main/system/gpu-vendor.ts` — GPU vendor detect, sonuç cache’li.
- `src/main/nvidia/scaling.ts` — registry snapshot/apply/restore PowerShell helpers.
- `src/main/games/prefs.ts` — per-profile `game-prefs.json`.
- `src/main/games/boost.ts` — boost-start’ta apply, exit hook’unda restore.
- IPC: `Games.SetTrueStretch`, `Games.ListPrefs`.

## Bilinen sınırlar

- AMD ve Intel scaling override’ı sonraki cycle’larda.
- Game native res’te çalışıyorsa stretch tetiklenmez (driver scaling kullanmıyor).
- Per-game custom resolution forcing kapsam dışı — oyunun kendi config’iyle ayarlanır.
```

- [ ] **Step 5: Run release pipeline**

Run: `python scripts/release.py 0.15.0 --yes`
Expected: package.json bump → changelog prepend → build:win → vds_deploy.py upload → vellumtweaks-web deploy → release-notes archived to `release-notes.v0.15.0.md`. Output ends with `==> Done. v0.15.0 released.`

- [ ] **Step 6: Final sanity**

Run: `git status`
Expected: working tree clean (release.py archived release-notes.md).

Run: `git log --oneline -10`
Expected: see the 9 task commits + the version bump from release.py.

---

## Self-review notes

**Spec coverage check:**
- [x] NVIDIA detection — Task 2
- [x] Per-game `trueStretch` preference persisted — Task 4 + 7
- [x] Snapshot before apply — Task 5 + 9
- [x] Apply Full-Screen + GPU scaling — Task 5 + 9
- [x] Restore on game exit — Task 9
- [x] AMD/Intel UI hidden — Task 8
- [x] Orphan recovery — Task 10
- [x] Boost & Play integration — Task 9
- [x] Verification flow — Task 11
- [x] Release shipping — Task 11

**Type consistency:**
- `ScalingSnapshot.monitors` shape used identically in `readScalingSnapshot`, `restoreScaling`, `recoverPendingScalingSnapshot`.
- `GamePrefs` shape used identically in `prefs.ts`, store, IPC, modal.

**No placeholders found.** All steps contain runnable code or exact commands.
