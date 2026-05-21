export type RiskLevel = 'safe' | 'moderate' | 'advanced';

export type TweakCategory =
  | 'network'
  | 'gaming'
  | 'system'
  | 'privacy'
  | 'hardware'
  | 'cleanup'
  | 'services'
  | 'startup';

export interface TweakResult {
  ok: boolean;
  message?: string;
  details?: string;
  changedKeys?: string[];
  bytesFreed?: number;
}

export type Tier = 'free' | 'premium';

export interface TweakDescriptor {
  id: string;
  category: TweakCategory;
  name: string;
  description: string;
  risk: RiskLevel;
  reversible: boolean;
  requiresRestart: boolean;
  reference?: string;
  /** Default 'free'. Premium tweaks render as locked for free users. */
  tier?: Tier;
  /** Sub-category id within the page's tab strip (e.g. 'tcp' | 'dns' | 'gpu').
   *  Tweaks without a subcategory fall into the page's catch-all bucket. */
  subcategory?: string;
  /** Optional hand-authored cautionary note. When set, the card surfaces a
   *  red ⚠ "Warning" badge with this text in a tooltip. */
  warning?: string;
  /** Whether Vellum recommends applying this tweak on a typical machine.
   *  Defaults to true. The S.3 analyzer keys off this field. */
  recommended?: boolean;
}

export interface TweakRuntimeStatus {
  applied: boolean;
  available: boolean;
  unavailableReason?: string;
  /** Smart analyzer verdict: 'recommended' = system would benefit from
   *  applying this; 'optimal' = nothing to do; 'skip' = not applicable
   *  on this hardware/OS combination. Always populated by listWithStatus. */
  verdict: AnalyzerVerdict;
  /** Optional one-liner explaining why this verdict was chosen — surfaces
   *  in tooltips next to the verdict chip. */
  verdictReason?: string;
}

export type AnalyzerVerdict = 'recommended' | 'optimal' | 'skip';

export type TweakWithStatus = TweakDescriptor & TweakRuntimeStatus;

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

export interface ElevationStatus {
  isAdministrator: boolean;
  username: string;
}

export type ServiceStartType = 'Disabled' | 'Manual' | 'Automatic' | 'AutomaticDelayedStart';
export type ServiceStatus = 'Running' | 'Stopped' | 'Paused' | 'Unknown';

export interface ServiceInfo {
  name: string;
  displayName: string;
  status: ServiceStatus;
  startType: ServiceStartType;
  note?: string;
}

export interface StartupItem {
  scope: 'HKCU\\Run' | 'HKLM\\Run' | 'StartupFolder' | 'TaskScheduler';
  name: string;
  command: string;
  enabled: boolean;
  publisher?: string;
  identifier: string;
}

export interface SystemUsage {
  cpuPercent: number;
  memUsedGb: number;
  memTotalGb: number;
  memPercent: number;
}

export interface ProfileBuiltIn {
  id: string;
  name: string;
  description: string;
  tweakIds: string[];
}

export interface BenchmarkResult {
  ts: number;
  pingMs: number | null;
  processCount: number;
  freeMemoryMb: number;
  totalMemoryMb: number;
  uptimeSeconds: number;
  runningServiceCount: number;
}

export interface AppPackage {
  name: string;
  displayName: string;
  publisher: string;
  isSystemApp: boolean;
  isBloat: boolean;
}

/* === Game library / FPS hub ============================================= */

export type GameGenre = 'fps' | 'br' | 'moba' | 'sports' | 'mmo' | 'other';

export type GameDetectRule =
  | { kind: 'steam-appid'; appid: string }
  | { kind: 'epic-appname'; appName: string }
  | { kind: 'riot-product'; productId: string }
  | { kind: 'exe-path'; paths: string[]; exe: string };

export interface BestSettingsNote {
  /** Section heading, e.g. "Grafikler" / "Mouse" / "Network". */
  heading: string;
  /** Each line is a short recommendation. */
  items: string[];
}

export interface GameProfile {
  id: string;
  name: string;
  genre: GameGenre;
  /** Tweaks applied when "Boost & Play" runs. Order matters. */
  tweakIds: string[];
  detect: GameDetectRule[];
  bestSettings?: BestSettingsNote[];
  /** Single emoji or short text used as a card icon fallback. */
  icon?: string;
  /** Accent hex (without #) used to tint the lettermark fallback + glyph. */
  accent?: string;
  /**
   * Optional remote image URL for the card header. We use Steam's public CDN
   * for games with a known appid (header.jpg ~460x215). When absent, the
   * card renders a typographic lettermark with the game's name on a
   * gradient surface — keeping the visual rhythm consistent.
   */
  headerUrl?: string;
  /**
   * How the headerUrl should be composed inside the card's 16:9 panel.
   *   - 'cover': the image is the whole panel (Steam-style banner art).
   *   - 'logo':  the image is centered on a gradient bed with the GameIcon
   *              glyph as a watermark — used when only a transparent
   *              wordmark/logo is available (e.g. Wikimedia Commons).
   * Defaults to 'cover'.
   */
  headerStyle?: 'cover' | 'logo';
}

export interface DetectedGame {
  /** Matches a GameProfile.id. */
  profileId: string;
  /** Display name (overrides profile name when known). */
  name: string;
  installPath: string;
  executablePath: string | null;
  /** Launcher URI like 'steam://rungameid/730'. Preferred over raw exe. */
  launchUri: string | null;
  source:
    | 'steam'
    | 'epic'
    | 'riot'
    | 'battlenet'
    | 'ubisoft'
    | 'ea'
    | 'rockstar'
    | 'gog'
    | 'manual';
}

export type BoostProgressEvent =
  | { phase: 'starting'; total: number }
  | { phase: 'tweak-applied'; index: number; total: number; tweakId: string; ok: boolean }
  | { phase: 'launching'; method: 'uri' | 'exe' }
  | { phase: 'launched' }
  | { phase: 'error'; message: string };

export type GameExitEvent =
  | { reason: 'normal'; revertedCount: number }
  | { reason: 'no-revert' }
  | { reason: 'error'; message: string };

export interface AccountUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
}

export interface AccountLicense {
  key: string;
  tier: Tier;
  machinesUsed: number;
  machinesAllowed: number;
}

export interface AccountInfo {
  user: AccountUser;
  license: AccountLicense;
  /** ISO timestamp when the refresh token expires; for UI hints only. */
  expiresAt: string;
}

export type LoginFlowEvent =
  | { phase: 'idle' }
  | { phase: 'opening'; manualCode: string }
  | { phase: 'waiting'; manualCode: string }
  | { phase: 'confirming'; arrivedVia: 'protocol' | 'polling' }
  | { phase: 'verifying' }
  | { phase: 'success' }
  | { phase: 'error'; message: string };

export interface UpdateInfoEvent {
  type: 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  version?: string;
  percent?: number;
  message?: string;
  /** True only for the very first 'available' detection of this app session. */
  isInitial?: boolean;
  releaseNotes?: string;
}

/**
 * Per-game user preferences persisted independently of the static
 * GameProfile catalog. Map keyed by GameProfile.id.
 */
export interface GamePrefs {
  /** When true, Boost & Play sets NVIDIA scaling to Full-Screen for the
   *  duration of this game's session. NVIDIA-only; ignored on AMD/Intel. */
  trueStretch?: boolean;
}
