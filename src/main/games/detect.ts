import { promises as fs } from 'node:fs';
import path from 'node:path';
import { runPowerShell } from '../core/powershell';
import { logger } from '../core/logger';
import { GAME_PROFILES } from './profiles';
import type { DetectedGame, GameProfile } from '@shared/types';

/**
 * Soft, best-effort game detection. Each scan strategy is independent and
 * any failure is logged + skipped. Result is deduped by profileId — if the
 * same game is found via multiple sources, the first match wins (priority:
 * Steam → Epic → Riot → manual exe scan).
 *
 * After deduping we run an exe-path enrichment pass: URI-launched games
 * (Steam/Riot) come back with `executablePath: null` because the launcher
 * URI is enough to start them. But several downstream features
 * (UserGpuPreferences overrides, process suspender heuristics, the boost
 * watcher) work better with a real exe path. We try each profile's
 * `exe-path` detect rules to fill in a path without changing the
 * authoritative `source` or `launchUri`.
 */
export async function detectGames(): Promise<DetectedGame[]> {
  const results: DetectedGame[] = [];
  const seen = new Set<string>();

  const push = (g: DetectedGame): void => {
    if (seen.has(g.profileId)) return;
    seen.add(g.profileId);
    results.push(g);
  };

  // 1. Steam
  try {
    const steamGames = await scanSteam();
    for (const g of steamGames) push(g);
  } catch (err) {
    logger.warn('Steam scan failed:', err);
  }

  // 2. Epic Games
  try {
    const epicGames = await scanEpic();
    for (const g of epicGames) push(g);
  } catch (err) {
    logger.warn('Epic scan failed:', err);
  }

  // 3. Riot Games
  try {
    const riotGames = await scanRiot();
    for (const g of riotGames) push(g);
  } catch (err) {
    logger.warn('Riot scan failed:', err);
  }

  // 4. Generic exe-path scan for everything else
  try {
    const exeGames = await scanExePaths();
    for (const g of exeGames) push(g);
  } catch (err) {
    logger.warn('Exe scan failed:', err);
  }

  // Enrichment pass — fill in executablePath for URI-source games.
  for (const g of results) {
    if (g.executablePath) continue;
    const profile = GAME_PROFILES.find((p) => p.id === g.profileId);
    if (!profile) continue;
    for (const rule of profile.detect) {
      if (rule.kind !== 'exe-path') continue;
      for (const raw of rule.paths) {
        const expanded = expandEnv(raw);
        const exePath = path.join(expanded, rule.exe);
        try {
          await fs.access(exePath);
          g.executablePath = exePath;
          break;
        } catch {
          /* try next */
        }
      }
      if (g.executablePath) break;
    }
  }

  return results;
}

/* ─── Steam ─────────────────────────────────────────────────────────────── */

async function scanSteam(): Promise<DetectedGame[]> {
  const steamPath = await readSteamInstallPath();
  if (!steamPath) return [];

  const libsFile = path.join(steamPath, 'steamapps', 'libraryfolders.vdf');
  let libVdf: string;
  try {
    libVdf = await fs.readFile(libsFile, 'utf8');
  } catch {
    return [];
  }

  const libraries = parseSteamLibraries(libVdf);
  const installed = new Map<string, { name: string; libPath: string }>();
  for (const libPath of libraries) {
    const acfDir = path.join(libPath, 'steamapps');
    let entries: string[];
    try {
      entries = await fs.readdir(acfDir);
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.startsWith('appmanifest_') || !e.endsWith('.acf')) continue;
      try {
        const txt = await fs.readFile(path.join(acfDir, e), 'utf8');
        const appid = extractField(txt, 'appid');
        const name = extractField(txt, 'name');
        if (appid && name) installed.set(appid, { name, libPath });
      } catch {
        /* skip */
      }
    }
  }

  const out: DetectedGame[] = [];
  for (const profile of GAME_PROFILES) {
    for (const rule of profile.detect) {
      if (rule.kind !== 'steam-appid') continue;
      const hit = installed.get(rule.appid);
      if (hit) {
        out.push({
          profileId: profile.id,
          name: hit.name || profile.name,
          installPath: path.join(hit.libPath, 'steamapps', 'common'),
          executablePath: null,
          launchUri: `steam://rungameid/${rule.appid}`,
          source: 'steam'
        });
        break;
      }
    }
  }
  return out;
}

async function readSteamInstallPath(): Promise<string | null> {
  // Prefer 32-bit registry view; Steam writes both but WOW6432Node is canonical.
  const ps = `
    $candidates = @(
      'HKLM:\\SOFTWARE\\WOW6432Node\\Valve\\Steam',
      'HKLM:\\SOFTWARE\\Valve\\Steam',
      'HKCU:\\SOFTWARE\\Valve\\Steam'
    )
    foreach ($k in $candidates) {
      try {
        $p = (Get-ItemProperty -Path $k -ErrorAction Stop).InstallPath
        if ($p) { Write-Output $p; break }
      } catch {}
    }
  `;
  const r = await runPowerShell(ps, { timeoutMs: 6_000 });
  if (!r.ok) return null;
  const out = r.stdout.trim();
  return out.length > 0 ? out : null;
}

function parseSteamLibraries(vdf: string): string[] {
  // libraryfolders.vdf has entries like:  "path"   "C:\\SteamLibrary"
  const paths: string[] = [];
  const re = /"path"\s+"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(vdf)) !== null) {
    paths.push(m[1]!.replace(/\\\\/g, '\\'));
  }
  return paths;
}

function extractField(acf: string, field: string): string | null {
  const re = new RegExp(`"${field}"\\s+"([^"]+)"`, 'i');
  const m = acf.match(re);
  return m ? m[1]! : null;
}

/* ─── Epic Games ────────────────────────────────────────────────────────── */

async function scanEpic(): Promise<DetectedGame[]> {
  const manifestDir = path.join(
    process.env.PROGRAMDATA ?? 'C:\\ProgramData',
    'Epic',
    'EpicGamesLauncher',
    'Data',
    'Manifests'
  );
  let entries: string[];
  try {
    entries = await fs.readdir(manifestDir);
  } catch {
    return [];
  }

  const installed: Array<{
    appName: string;
    displayName: string;
    installLocation: string;
    launchExe: string;
  }> = [];

  for (const e of entries) {
    if (!e.endsWith('.item')) continue;
    try {
      const j = JSON.parse(
        await fs.readFile(path.join(manifestDir, e), 'utf8')
      ) as {
        AppName?: string;
        DisplayName?: string;
        InstallLocation?: string;
        LaunchExecutable?: string;
      };
      if (j.AppName && j.DisplayName && j.InstallLocation) {
        installed.push({
          appName: j.AppName,
          displayName: j.DisplayName,
          installLocation: j.InstallLocation,
          launchExe: j.LaunchExecutable ?? ''
        });
      }
    } catch {
      /* skip malformed manifest */
    }
  }

  const out: DetectedGame[] = [];
  for (const profile of GAME_PROFILES) {
    for (const rule of profile.detect) {
      if (rule.kind !== 'epic-appname') continue;
      const hit = installed.find(
        (g) =>
          g.appName.toLowerCase() === rule.appName.toLowerCase() ||
          g.displayName.toLowerCase() === rule.appName.toLowerCase()
      );
      if (hit) {
        out.push({
          profileId: profile.id,
          name: hit.displayName || profile.name,
          installPath: hit.installLocation,
          executablePath: hit.launchExe
            ? path.join(hit.installLocation, hit.launchExe)
            : null,
          launchUri: `com.epicgames.launcher://apps/${hit.appName}?action=launch&silent=true`,
          source: 'epic'
        });
        break;
      }
    }
  }
  return out;
}

/* ─── Riot Games ────────────────────────────────────────────────────────── */

async function scanRiot(): Promise<DetectedGame[]> {
  const metadataDir = path.join(
    process.env.PROGRAMDATA ?? 'C:\\ProgramData',
    'Riot Games',
    'Metadata'
  );
  let products: string[];
  try {
    products = await fs.readdir(metadataDir);
  } catch {
    return [];
  }

  const out: DetectedGame[] = [];
  for (const profile of GAME_PROFILES) {
    for (const rule of profile.detect) {
      if (rule.kind !== 'riot-product') continue;
      const productDir = products.find(
        (p) => p.toLowerCase() === rule.productId.toLowerCase()
      );
      if (productDir) {
        // Riot Client URI launcher format
        const productSlug = productDir.replace(/\.live$/, '');
        out.push({
          profileId: profile.id,
          name: profile.name,
          installPath: path.join(metadataDir, productDir),
          executablePath: null,
          launchUri: `riotclient://rso-auth/login?product=${productSlug}&launch=1`,
          source: 'riot'
        });
        break;
      }
    }
  }
  return out;
}

/* ─── Generic exe-path scan ─────────────────────────────────────────────── */

async function scanExePaths(): Promise<DetectedGame[]> {
  const out: DetectedGame[] = [];
  for (const profile of GAME_PROFILES) {
    for (const rule of profile.detect) {
      if (rule.kind !== 'exe-path') continue;
      const found = await findFirstExisting(profile, rule.paths, rule.exe);
      if (found) {
        out.push(found);
        break;
      }
    }
  }
  return out;
}

async function findFirstExisting(
  profile: GameProfile,
  candidatePaths: string[],
  exe: string
): Promise<DetectedGame | null> {
  for (const raw of candidatePaths) {
    const expanded = expandEnv(raw);
    const exePath = path.join(expanded, exe);
    try {
      await fs.access(exePath);
      return {
        profileId: profile.id,
        name: profile.name,
        installPath: expanded,
        executablePath: exePath,
        launchUri: null,
        source: classifyLauncherFromPath(exePath)
      };
    } catch {
      /* not here, try next */
    }
  }
  return null;
}

/**
 * Best-effort path → launcher classification. We can't run the game without
 * picking the right launcher heartbeat, and most non-Steam games sit in
 * very recognizable directories. Anything we can't classify falls back to
 * 'manual' (no launcher watching), which is the conservative choice — same
 * behavior as before this heuristic existed.
 *
 * Order matters: more specific patterns first. Battle.net's `Call of Duty`
 * directory can also be matched by a manufacturer-neutral COD path, so the
 * Battle.net check comes before generic ones.
 */
function classifyLauncherFromPath(p: string): DetectedGame['source'] {
  const lower = p.toLowerCase();
  if (lower.includes('\\battle.net\\')) return 'battlenet';
  if (
    lower.includes('\\ubisoft\\ubisoft game launcher\\') ||
    lower.includes('\\ubisoft connect\\') ||
    lower.includes('\\ubisoft\\games\\')
  ) {
    return 'ubisoft';
  }
  if (
    lower.includes('\\ea games\\') ||
    lower.includes('\\origin games\\') ||
    lower.includes('\\ea desktop\\') ||
    lower.includes('\\electronic arts\\')
  ) {
    return 'ea';
  }
  if (lower.includes('\\rockstar games\\')) return 'rockstar';
  if (lower.includes('\\gog galaxy\\games\\') || lower.includes('\\gog.com\\games\\')) {
    return 'gog';
  }
  return 'manual';
}

function expandEnv(p: string): string {
  return p.replace(/%([^%]+)%/g, (_, name: string) => {
    return process.env[name] ?? '';
  });
}
