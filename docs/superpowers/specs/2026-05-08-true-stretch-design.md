# True Stretch — Boost & Play integration (NVIDIA only)

**Status:** Approved design · 2026-05-08
**Owner:** oguz
**Implements:** Optional per-game GPU scaling override during Boost & Play

---

## Why

CS, Valorant, and similar competitive FPS players commonly run at 4:3 sub-native resolutions (1024×768, 1280×960). On a 16:9 panel the GPU's default scaling policy adds black bars. Players who want bigger character models manually open NVIDIA Control Panel → Display → Adjust desktop size and position → Scaling → "Full-screen" + "Perform scaling on: GPU". This is a clicky workflow they have to redo every time their driver resets, and it has to be remembered when switching between stretch-and-not-stretch games.

LagoFast and similar boost tools surface this as a one-click setting tied to a game profile. Vellum already owns the "boost a game" flow; True Stretch is a natural extension of it.

## Scope (V1)

**In scope:**
- NVIDIA GPU detection (vendor only — model is irrelevant)
- Per-game `trueStretch` boolean preference, persisted on the game profile
- Boost-time apply: snapshot current scaling registry, write Full-Screen + GPU-scaling values
- Game-exit revert: restore the snapshot
- UI surface: toggle row inside `GameDetailModal`, hidden when GPU is not NVIDIA

**Out of scope (later cycles):**
- AMD ADL SDK / registry path
- Intel Graphics Command Center registry
- Per-game custom resolution forcing (the game itself sets resolution; we only change scaling policy)
- Multi-monitor display selection (V1 writes to all NVIDIA-attached monitors; native-res displays no-op)
- NvAPI native binding / bundled helper executable (registry path is stable today)
- NVIDIA Reflex / Latency Mode integration

## User flow

```
1. User opens Gaming → clicks a game card → GameDetailModal opens.
2. New row in modal: "True Stretch · Full-screen scaling"
   subtitle: "4:3 oyunlar tüm panele yayılır (sadece NVIDIA)"
   Switch ON/OFF.
   - Hidden entirely when SystemInfo.gpuVendor !== 'nvidia'.
   - When hidden, footer adds: "AMD ve Intel desteği sonraki sürümlerde."
3. Toggle persists to games.json (existing per-profile store).
4. User clicks "Boost & Play" on the card:
   a. Boost listener checks profile.trueStretch === true && gpuVendor === 'nvidia'.
   b. Snapshots current Scaling + ScalingMode values per NVIDIA display key.
      Writes the snapshot to backups/nvidia-scaling-<timestamp>.json.
   c. Sets Scaling=2 (Full-Screen) and ScalingMode=1 (GPU) on every key.
   d. Existing tweak chain runs (mouse-accel-off, timer-resolution, etc.).
   e. Game launches.
5. Game process exit detected by BoostListener → revert hook fires:
   a. Existing tweak revert flow runs.
   b. NVIDIA scaling snapshot is restored.
   c. Snapshot file deleted.
6. Toggle remains ON for the profile — next Boost re-applies. User-visible
   state is preference, not application.
```

## Architecture

### New types (shared)

```ts
// src/shared/types.ts
export interface GameProfile {
  // ...existing fields...
  /** When true, Boost & Play sets NVIDIA scaling to Full-Screen for the
   *  duration of the game session. NVIDIA-only; ignored on AMD/Intel. */
  trueStretch?: boolean;
}

export interface SystemInfo {
  // ...existing fields...
  gpuVendor: 'nvidia' | 'amd' | 'intel' | 'other';
}
```

### New modules

**`src/main/nvidia/scaling.ts`** — registry helpers.

```ts
interface MonitorScalingSnapshot {
  /** Map<registryKeyName, {Scaling, ScalingMode}> */
  monitors: Record<string, { Scaling: number | null; ScalingMode: number | null }>;
}

export async function readScalingSnapshot(): Promise<MonitorScalingSnapshot>;
export async function applyFullScreenScaling(): Promise<{ ok: boolean; affected: number; error?: string }>;
export async function restoreScaling(snapshot: MonitorScalingSnapshot): Promise<{ ok: boolean; error?: string }>;
```

Internally PowerShell-driven. Registry path:
```
HKLM\SYSTEM\CurrentControlSet\Services\nvlddmkm\State\DisplaySettings\<MonitorKey>
```
Two values written per monitor:
- `Scaling` REG_DWORD: `2` = Full-Screen (apply); previously `0`/`3` = Aspect Ratio (default)
- `ScalingMode` REG_DWORD: `1` = GPU scaling (apply); previously `0` = Display scaling

If the path doesn't exist (driver version variation) the apply fails fast and surfaces the error. Implementation will validate exact path on R570+ driver during dev.

**`src/main/system/gpu-vendor.ts`** — vendor detection, called once at app boot, cached.

```ts
export async function detectGpuVendor(): Promise<SystemInfo['gpuVendor']>;
```

PowerShell:
```ps
(Get-CimInstance Win32_VideoController).Name -join ';'
```

Match `NVIDIA|GeForce|RTX|GTX|Quadro` → `'nvidia'`. Then `AMD|Radeon|RX` → `'amd'`. Then `Intel|Iris|UHD` → `'intel'`. Else `'other'`.

### Modified modules

**`src/main/games/boost.ts`** (or wherever Boost & Play orchestrates):
- Before tweak chain: if NVIDIA + profile.trueStretch:
  ```ts
  const snapshot = await readScalingSnapshot();
  await writeJson(`nvidia-scaling-${ts}.json`, snapshot);
  await applyFullScreenScaling();
  ```
- After game-exit revert chain:
  ```ts
  const snapshot = await readJson(`nvidia-scaling-${ts}.json`);
  if (snapshot) {
    await restoreScaling(snapshot);
    await deleteJson(...);
  }
  ```

**`src/main/games/store.ts`** — handle `trueStretch` field on save/load (existing JSON schema is already flexible; just ensure round-trip).

**`src/renderer/src/stores/games.ts`** — new action:
```ts
setTrueStretch: (profileId: string, on: boolean) => Promise<void>;
```
IPC: new channel `Games.SetTrueStretch` → main updates profile, persists, returns updated DetectedGame.

**`src/renderer/src/components/games/GameDetailModal.tsx`** — new toggle row, conditional on `useSystem(s => s.gpuVendor) === 'nvidia'`.

## Edge cases

| Scenario | Behavior |
|---|---|
| Multi-monitor; only one is the gaming display | Apply writes to all NVIDIA-attached monitors. On native-res monitors scaling never engages, so no visible effect. |
| Game crashes; exit hook misses | Existing `boost-error` flow handles cleanup; same revert path runs |
| Vellum killed mid-game | Snapshot file persists on disk. Next Vellum launch detects orphan `nvidia-scaling-*.json`, prompts user "Önceki oyundan kalan scaling override var, geri alınsın mı?" → user-confirmed restore |
| Registry write rejected (UAC/privileges) | Boost continues without scaling change. Toast: "True Stretch atlandı — admin yetkisi gerekli." Game tweaks still apply normally. |
| NVIDIA driver path changed in future version | Apply returns error. Spec-time fallback: try `HKLM\SOFTWARE\NVIDIA Corporation\Global\NVTweak\Display\<*>` keys. If neither path works, surface error and skip scaling change. |
| User toggles trueStretch ON, GPU is non-NVIDIA | Toggle is hidden in UI — this state shouldn't be reachable. If somehow set programmatically, boost ignores it (vendor check). |
| User has multi-GPU (Optimus laptop) | Detection picks the first NVIDIA controller; scaling registry already segregated by display key. Should work; needs validation. |

## Risk

- **Driver path validity.** The exact registry value names (`Scaling`, `ScalingMode`) are documented in driver internals but not in NVIDIA's public docs. We rely on the values being stable across R5xx-R6xx drivers. Mitigation: implementation phase tests on at least 2 driver versions; fallback logic added.
- **Display refresh timing.** We rely on the game's own resolution-change at launch to make the driver re-read scaling settings. If the game *doesn't* change resolution (runs at desktop res), our settings might not apply until next display mode change. Acceptable for V1 — this only affects games already running at native res, where scaling has nothing to do anyway.
- **No NvAPI fallback.** If the registry approach proves unreliable in production, we'll need to add NvAPI binding (a much bigger change). V1 ships without that fallback to keep scope tight; we'll re-evaluate after release telemetry.

## Verification plan

Manual, no automated tests for this V1 (registry-driven, hardware-dependent):

1. NVIDIA RTX 30/40-series desktop with R5xx+ driver, single 1920×1080 monitor.
2. Game profile for CS2 with `trueStretch: ON`. Game configured to launch at 1024×768.
3. Boost & Play → game launches → confirm image fills full panel (no black bars).
4. Quit game → desktop returns to native; NVIDIA Control Panel scaling = "Aspect Ratio" (the original).
5. Repeat with `trueStretch: OFF` → game launches with black bars (no override applied).
6. AMD/Intel system: confirm toggle is hidden in GameDetailModal; Boost & Play unaffected.
7. UAC-denied write: change registry permissions to deny, confirm graceful skip + toast.

## Out of scope — explicit "no" list

To prevent scope creep this turn:

- No global "Always True Stretch" tweak in Hardware page. (Future cycle if requested.)
- No display-selector UI for multi-monitor users. (V1 writes to all NVIDIA displays; works in 99% of single-gaming-monitor setups.)
- No analytics on toggle usage. (Privacy-preserving; if we want telemetry, separate spec.)
- No NvAPI/NVStretchControl fallback. (Registry path proves itself in V1.)
- No support for force-resolution-change ("ben 1024×768'de oynamak istiyorum" → game config'inde set etsin).

---

## Implementation transition

Once this spec is approved:
1. Invoke `writing-plans` skill to break the design into ordered, testable implementation steps.
2. Plan covers: type additions, GPU detection, registry module, IPC channel, store action, UI toggle row, boost integration, orphan snapshot recovery.
3. Each step ships with verification.
