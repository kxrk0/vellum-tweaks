import { runPowerShell } from '../../core/powershell';

/**
 * Probe whether at least one up physical adapter exposes a given advanced
 * property — used by NIC tweaks' `isAvailable()` so the analyzer can skip
 * them on systems whose drivers don't ship the property at all. Without
 * this gate, those tweaks would surface as "recommended", and the bulk
 * "Önerilenleri uygula" flow would then fail them one-by-one with the
 * familiar "Hiçbir adaptör desteklemiyor" message.
 *
 * Probes are cached for the lifetime of the main process — driver
 * capabilities don't change between IPC list refreshes, and re-probing on
 * every refresh would add a 400-800ms PowerShell call per tweak.
 */

type Probe = {
  /** One or more localized advanced-property display names to try. */
  displayName?: string | string[];
  /** One or more registry keywords to try (e.g. `*FlowControl`). */
  keyword?: string | string[];
};

function toArr(v: string | string[] | undefined): string[] {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

function psEscape(s: string): string {
  return s.replace(/'/g, "''");
}

const cache = new Map<string, Promise<boolean>>();

function cacheKey(probe: Probe): string {
  return JSON.stringify({
    d: toArr(probe.displayName).slice().sort(),
    k: toArr(probe.keyword).slice().sort()
  });
}

/**
 * Does at least one up physical adapter expose the requested advanced
 * property? Tries every supplied `displayName` then every `keyword`.
 * Returns true on the first hit; false if every probe comes back empty.
 */
export function anyAdapterHasProperty(probe: Probe): Promise<boolean> {
  const key = cacheKey(probe);
  const cached = cache.get(key);
  if (cached) return cached;

  const lookups: string[] = [];
  for (const d of toArr(probe.displayName)) {
    lookups.push(
      `Get-NetAdapterAdvancedProperty -Name $a.Name -DisplayName '${psEscape(d)}' -ErrorAction SilentlyContinue`
    );
  }
  for (const k of toArr(probe.keyword)) {
    lookups.push(
      `Get-NetAdapterAdvancedProperty -Name $a.Name -RegistryKeyword '${psEscape(k)}' -ErrorAction SilentlyContinue`
    );
  }
  if (lookups.length === 0) {
    const p = Promise.resolve(false);
    cache.set(key, p);
    return p;
  }

  const ps = `
    $found = $false
    Get-NetAdapter -Physical -ErrorAction SilentlyContinue |
      Where-Object Status -eq 'Up' |
      ForEach-Object {
        if ($found) { return }
        $a = $_
        ${lookups.map((l) => `if (-not $found) { $p = ${l}; if ($p) { $found = $true } }`).join('\n        ')}
      }
    if ($found) { 'YES' } else { 'NO' }
  `;

  const p = runPowerShell(ps, { timeoutMs: 10_000 })
    .then((r) => r.ok && /YES/.test(r.stdout))
    .catch(() => false);
  cache.set(key, p);
  return p;
}

/**
 * Convenience wrapper matching the shape `isAvailable` expects. Same probe
 * semantics as `anyAdapterHasProperty`, plus a localized reason string for
 * the UI when nothing supports the property.
 */
export async function nicPropertyAvailability(
  probe: Probe,
  unavailableReason: string
): Promise<{ available: boolean; reason?: string }> {
  const has = await anyAdapterHasProperty(probe);
  return has ? { available: true } : { available: false, reason: unavailableReason };
}

/**
 * Does `Get-NetAdapterRsc` return anything on this machine? Some NICs —
 * especially Wi-Fi adapters — don't implement the RSC OID at all, in
 * which case the cmdlet returns nothing and the tweak has no surface to
 * act on.
 */
export function anyAdapterSupportsRsc(): Promise<boolean> {
  const key = '__rsc__';
  const cached = cache.get(key);
  if (cached) return cached;

  const ps = `
    $items = Get-NetAdapterRsc -ErrorAction SilentlyContinue
    if ($items) { 'YES' } else { 'NO' }
  `;
  const p = runPowerShell(ps, { timeoutMs: 8_000 })
    .then((r) => r.ok && /YES/.test(r.stdout))
    .catch(() => false);
  cache.set(key, p);
  return p;
}

/**
 * Does `HKLM:\…\NetBT\Parameters\Interfaces` contain at least one Tcpip_*
 * subkey? On a system with no NIC bindings (rare; usually only after a
 * fresh image), NetBIOS-over-TCP has no interfaces to disable.
 */
export function anyNetbtInterfaceExists(): Promise<boolean> {
  const key = '__netbt__';
  const cached = cache.get(key);
  if (cached) return cached;

  const ps = `
    $base = 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\NetBT\\Parameters\\Interfaces'
    $any = Get-ChildItem $base -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -like 'Tcpip_*' } | Select-Object -First 1
    if ($any) { 'YES' } else { 'NO' }
  `;
  const p = runPowerShell(ps, { timeoutMs: 6_000 })
    .then((r) => r.ok && /YES/.test(r.stdout))
    .catch(() => false);
  cache.set(key, p);
  return p;
}
