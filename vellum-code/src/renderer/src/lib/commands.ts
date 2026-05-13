/**
 * Universal command registry — Phase 7A.
 *
 * Provides a cmdk-style command palette backbone. Commands can be both
 * slash-invokable (via slash-commands.ts) and palette-invokable — the
 * concerns are separate; slash-commands.ts is not touched.
 *
 * Recent commands are persisted to localStorage (last 10 IDs).
 */

export type CommandGroup = 'File' | 'View' | 'Agent' | 'Settings' | 'Layout' | 'Help' | 'Editor';

export interface CommandKeybinding {
  /** Platform-normalized: 'cmd' means Meta on Mac, Ctrl on Win/Linux. */
  modifiers: ('cmd' | 'shift' | 'alt')[];
  key: string;
}

export interface Command {
  id: string;
  label: string;
  description?: string;
  group: CommandGroup;
  keybinding?: CommandKeybinding;
  /** When false, hidden from palette but keybinding still fires. Defaults true. */
  visible?: boolean;
  run: () => Promise<void> | void;
}

// ── Recents persistence ──────────────────────────────────────────────────────

const RECENTS_KEY = 'vellum.cmd.recents';
const RECENTS_MAX = 10;

function loadRecents(): string[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

function saveRecents(ids: string[]): void {
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(ids));
  } catch {
    // localStorage unavailable — degrade silently.
  }
}

// ── Fuzzy scorer ─────────────────────────────────────────────────────────────

/**
 * fzf-style char-skip fuzzy scorer.
 * Returns null when no match. Higher score = better match.
 * Rewards: prefix matches, consecutive runs. Penalises: gaps.
 */
export function fuzzyScore(query: string, target: string): number | null {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = target.toLowerCase();

  let qi = 0;
  let score = 0;
  let consecutive = 0;

  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      // Consecutive run bonus
      consecutive++;
      score += consecutive * 2;
      // Prefix bonus
      if (ti === qi) score += 4;
      // Word-boundary bonus (after space, dash, dot, slash)
      if (ti > 0 && /[\s\-./]/.test(t[ti - 1]!)) score += 3;
      qi++;
    } else {
      consecutive = 0;
    }
  }

  if (qi < q.length) return null; // Not all chars matched.
  return score;
}

// ── Keybinding formatter ─────────────────────────────────────────────────────

const IS_MAC =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform);

/**
 * Formats a keybinding for display.
 * Example: ['cmd','shift'] + 'P' → '⌘⇧P' on Mac, 'Ctrl+Shift+P' on Win.
 */
export function formatKeybinding(kb: CommandKeybinding, platform?: 'mac' | 'win'): string {
  const isMac = platform ? platform === 'mac' : IS_MAC;

  if (isMac) {
    const parts: string[] = [];
    if (kb.modifiers.includes('cmd')) parts.push('⌘');
    if (kb.modifiers.includes('shift')) parts.push('⇧');
    if (kb.modifiers.includes('alt')) parts.push('⌥');
    // Key display: map special keys to symbols
    const keyMap: Record<string, string> = {
      enter: '↩',
      escape: '⎋',
      backspace: '⌫',
      delete: '⌦',
      tab: '⇥',
      arrowup: '↑',
      arrowdown: '↓',
      arrowleft: '←',
      arrowright: '→',
      '`': '`',
    };
    parts.push(keyMap[kb.key.toLowerCase()] ?? kb.key.toUpperCase());
    return parts.join('');
  }

  // Windows / Linux
  const parts: string[] = [];
  if (kb.modifiers.includes('cmd')) parts.push('Ctrl');
  if (kb.modifiers.includes('shift')) parts.push('Shift');
  if (kb.modifiers.includes('alt')) parts.push('Alt');
  const keyMap: Record<string, string> = {
    '`': '`',
    enter: 'Enter',
    escape: 'Esc',
  };
  parts.push(keyMap[kb.key.toLowerCase()] ?? kb.key.toUpperCase());
  return parts.join('+');
}

// ── Registry ─────────────────────────────────────────────────────────────────

export class CommandRegistry {
  private commands = new Map<string, Command>();
  private recents: string[] = loadRecents();

  register(cmd: Command): () => void {
    this.commands.set(cmd.id, cmd);
    return () => this.unregister(cmd.id);
  }

  unregister(id: string): void {
    this.commands.delete(id);
  }

  list(): Command[] {
    return Array.from(this.commands.values());
  }

  get(id: string): Command | undefined {
    return this.commands.get(id);
  }

  /**
   * Fuzzy-searches visible commands. Recent commands float to the top,
   * then results are sorted by match score descending.
   */
  search(query: string): Command[] {
    const all = this.list().filter((c) => c.visible !== false);
    if (!query.trim()) {
      // No query — show recent first, then alpha by group+label.
      return [...all].sort((a, b) => {
        const ai = this.recents.indexOf(a.id);
        const bi = this.recents.indexOf(b.id);
        if (ai !== -1 && bi !== -1) return ai - bi;
        if (ai !== -1) return -1;
        if (bi !== -1) return 1;
        const groupCmp = a.group.localeCompare(b.group);
        if (groupCmp !== 0) return groupCmp;
        return a.label.localeCompare(b.label);
      });
    }

    // Score against both label and description.
    const scored: Array<{ cmd: Command; score: number }> = [];
    for (const cmd of all) {
      const labelScore = fuzzyScore(query, cmd.label);
      const descScore = cmd.description ? fuzzyScore(query, cmd.description) : null;
      const best = Math.max(labelScore ?? -Infinity, (descScore ?? -Infinity));
      if (best > -Infinity) {
        // Recency bonus: top-of-recents list = +20, falling linearly.
        const recentIdx = this.recents.indexOf(cmd.id);
        const recentBonus = recentIdx !== -1 ? Math.max(0, 20 - recentIdx * 2) : 0;
        scored.push({ cmd, score: best + recentBonus });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.cmd);
  }

  recordRecent(id: string): void {
    this.recents = [id, ...this.recents.filter((r) => r !== id)].slice(0, RECENTS_MAX);
    saveRecents(this.recents);
  }
}

export const commandRegistry = new CommandRegistry();
