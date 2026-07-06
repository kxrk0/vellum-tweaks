/**
 * Danger gate — classifies shell commands whose blast radius justifies a
 * one-time confirmation EVEN in bypass-permissions mode. The user opted out
 * of routine prompts, not out of a seatbelt: this list is deliberately
 * narrow and high-precision (catastrophe-class only), because a chatty gate
 * would just teach the user to click through it.
 *
 * Returns a short human-readable label of the matched hazard, or null.
 */

interface DangerPattern {
  re: RegExp;
  label: string;
}

const PATTERNS: DangerPattern[] = [
  // Recursive force deletes (POSIX + Windows + PowerShell).
  { re: /\brm\s+(-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*)\b/i, label: 'recursive force delete (rm -rf)' },
  { re: /\brmdir\s+\/s\b/i, label: 'recursive directory delete (rmdir /s)' },
  { re: /\bdel\s+(\/[a-z]\s+)*\/s\b/i, label: 'recursive delete (del /s)' },
  { re: /\bRemove-Item\b[^\n|;&]*-Recurse\b[^\n|;&]*-Force\b/i, label: 'recursive force delete (Remove-Item)' },
  { re: /\bRemove-Item\b[^\n|;&]*-Force\b[^\n|;&]*-Recurse\b/i, label: 'recursive force delete (Remove-Item)' },

  // History rewrites / irreversible git.
  { re: /\bgit\s+push\b[^\n|;&]*(--force\b|--force-with-lease\b|\s-f\b)/i, label: 'force push' },
  { re: /\bgit\s+reset\s+--hard\b/i, label: 'hard reset (discards local changes)' },
  { re: /\bgit\s+clean\b[^\n|;&]*-[a-z]*f/i, label: 'git clean -f (deletes untracked files)' },
  { re: /\bgit\s+checkout\s+--\s+\./i, label: 'checkout -- . (discards all edits)' },
  // Case-sensitive on purpose: -D forces, -d is the safe merged-only delete.
  { re: /\bgit\s+branch\s+(-D|--delete\s+--force)\b/, label: 'force branch delete' },

  // Databases.
  { re: /\bDROP\s+(TABLE|DATABASE|SCHEMA)\b/i, label: 'DROP statement' },
  { re: /\bTRUNCATE\s+TABLE\b/i, label: 'TRUNCATE TABLE' },

  // Disk / filesystem nukes.
  { re: /\bmkfs(\.[a-z0-9]+)?\b/i, label: 'filesystem format (mkfs)' },
  { re: /\bformat\s+[a-z]:/i, label: 'drive format' },
  { re: /\bdd\s+[^\n|;&]*of=\/dev\//i, label: 'raw disk write (dd)' },
  { re: />\s*\/dev\/sd[a-z]\b/i, label: 'raw disk write' },

  // Privilege / ownership sweeps.
  { re: /\bchmod\s+(-[a-z]*R[a-z]*\s+)?777\b/, label: 'chmod 777' },
  { re: /\bchown\s+-[a-z]*R\b/i, label: 'recursive chown' },

  // Package-manager global damage.
  { re: /\bnpm\s+publish\b/i, label: 'npm publish' },
];

export function classifyDanger(command: string): string | null {
  if (!command || !command.trim()) return null;
  for (const p of PATTERNS) {
    if (p.re.test(command)) return p.label;
  }
  return null;
}
