/**
 * prefs-store — non-secret CLI preferences (theme, bell, verbose-
 * errors, secret-warning toggle, etc.). Lives at
 * `~/.vellum/cli/prefs.json`. Distinct from secret-store so the
 * sensitive file can carry tighter perms.
 */

import type { ReasoningEffort } from '@shared/reasoning-effort';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Prefs {
  theme?: 'charcoal' | 'light' | 'hi-contrast';
  bell?: boolean;
  verboseErrors?: boolean;
  /** Mute the secret-in-prompt warning (default off → warning active). */
  allowSecrets?: boolean;
  /** Failover target — when a turn dies on a transient provider error
   *  after every retry, the agent switches here once per run and
   *  re-streams (same semantics as the desktop app). Set via
   *  `vellum config set failoverProvider/failoverModel`. */
  failoverProvider?: string;
  failoverModel?: string;
  /**
   * Opt in to Anthropic's 1M-context beta (`vellum config set
   * anthropic1MContext true`). Off by default: it is priced differently above
   * 200k, so it is the user's call, and sending the header for a model that
   * cannot take it is a hard 400.
   *
   * `config set` validates no keys, so this was already writable — and
   * nothing read it back, while the welcome card claimed 1M unconditionally.
   */
  anthropic1MContext?: boolean;
  /** `/effort` or `vellum config set reasoningEffort low` — how hard the
   *  model reasons. Absent: the provider's own default. */
  reasoningEffort?: ReasoningEffort;
}

function prefsPath(): string {
  return path.join(os.homedir(), '.vellum', 'cli', 'prefs.json');
}

export function readPrefs(): Prefs {
  try {
    const raw = fs.readFileSync(prefsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' ? parsed : {}) as Prefs;
  } catch {
    return {};
  }
}

export function writePrefs(patch: Partial<Prefs>): Prefs {
  const current = readPrefs();
  const next = { ...current, ...patch };
  try {
    fs.mkdirSync(path.dirname(prefsPath()), { recursive: true });
    fs.writeFileSync(prefsPath(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    /* best effort */
  }
  return next;
}

const SECRET_PATTERNS = [
  /\bsk-ant-[a-zA-Z0-9_-]{32,}\b/, // Anthropic
  /\bsk-[a-zA-Z0-9]{20,}\b/, // OpenAI / DeepSeek
  /\bgsk_[a-zA-Z0-9]{30,}\b/, // Groq
  /\bsk-or-[a-zA-Z0-9-]{20,}\b/, // OpenRouter
  /\bghp_[a-zA-Z0-9]{30,}\b/, // GitHub PAT
  /\bgithub_pat_[a-zA-Z0-9_]{50,}\b/, // GitHub fine-grained
  /\bAKIA[A-Z0-9]{16}\b/, // AWS access key id
  /\bAIza[a-zA-Z0-9_-]{30,}\b/, // Google API key
  /-----BEGIN [A-Z ]+ PRIVATE KEY-----/, // PEM
];

/**
 * Returns the matched-secret kind label, or null when nothing looks
 * sensitive. We never echo the secret itself, only its category.
 */
export function detectSecret(text: string): string | null {
  for (const re of SECRET_PATTERNS) {
    if (re.test(text)) {
      const src = re.source;
      if (src.includes('sk-ant')) return 'Anthropic API key';
      if (src.includes('sk-or')) return 'OpenRouter API key';
      if (src.includes('gsk_')) return 'Groq API key';
      if (src.includes('ghp_') || src.includes('github_pat')) return 'GitHub token';
      if (src.includes('AKIA')) return 'AWS access key';
      if (src.includes('AIza')) return 'Google API key';
      if (src.includes('PRIVATE KEY')) return 'PEM private key';
      return 'API key';
    }
  }
  return null;
}
