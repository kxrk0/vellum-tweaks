/**
 * Auto-mode classifier — picks a PermissionMode for a draft prompt without
 * a model call. Rule-based: keyword groups + structural heuristics.
 *
 * Rationale: Claude Code's "auto" mode classifies each prompt before the
 * agent run so risky requests still surface approvals while safe lookups
 * auto-approve. We don't want a billed LLM call per keystroke; a rule set
 * covers the common case at zero cost.
 */
import type { PermissionMode } from '@shared/types';

export type Confidence = 'high' | 'medium' | 'low';

export interface AutoModeRecommendation {
  recommendedMode: PermissionMode;
  reason: string;
  confidence: Confidence;
}

// ── Keyword groups ────────────────────────────────────────────────────────

// Strong destructive verbs → require explicit per-tool approval.
const DESTRUCTIVE = [
  // English
  'delete', 'remove', 'wipe', 'drop', 'purge', 'destroy',
  'force-push', 'force push', 'reset --hard', 'git reset',
  'deploy', 'release', 'publish',
  'uninstall', 'rm -rf', 'rmdir',
  'kill', 'terminate', 'truncate',
  // Turkish
  'sil', 'kaldır', 'kaldir', 'temizle', 'yayınla', 'yayinla',
  'yok et', 'yokte', 'durdur', 'iptal et', 'çöpe', 'cope',
];

// File-mutating verbs (and Turkish equivalents) → auto-approve edits, ask for the rest.
const EDIT = [
  // English
  'refactor', 'rename', 'fix', 'add', 'edit', 'change', 'update', 'modify',
  'write', 'create', 'implement', 'wire', 'extract', 'replace', 'patch',
  'migrate', 'port', 'convert', 'translate', 'rewrite', 'reformat',
  'extend', 'introduce', 'split', 'merge',
  // Turkish
  'ekle', 'düzelt', 'duzelt', 'değiştir', 'degistir', 'güncelle', 'guncelle',
  'yaz', 'oluştur', 'olustur', 'taşı', 'tasi', 'uygula',
  'yeniden yaz', 'bağla', 'bagla', 'düzenle', 'duzenle',
  'kodla', 'aktar', 'çevir', 'cevir', 'iyileştir', 'iyilestir',
  'refaktör', 'refaktor', 'yenile', 'birleştir', 'birlestir',
];

// Read-only verbs (and Turkish equivalents) → safe to bypass permissions.
const READ_ONLY = [
  // English question / inspect verbs
  'what', 'why', 'how', 'where', 'which', 'who',
  'show', 'show me', 'find', 'search', 'list', 'explain', 'describe',
  'summarize', 'summarise', 'read', 'view', 'inspect', 'check',
  'audit', 'analyze', 'analyse', 'review', 'compare', 'measure',
  // Turkish
  'nedir', 'nasıl', 'nasil', 'nerede', 'hangi', 'kim',
  'göster', 'goster', 'bul', 'listele', 'açıkla', 'acikla',
  'oku', 'incele', 'özetle', 'ozetle', 'karşılaştır', 'karsilastir',
  'tara', 'kontrol et', 'kontrol', 'bak', 'baksana', 'denetle',
  'görüntüle', 'goruntule', 'ara',
];

// Phrases that strongly imply destructive intent regardless of surrounding words.
const HARD_DESTRUCTIVE_PHRASES = [
  /\brm\s+-r/i,
  /\bgit\s+push\s+--force\b/i,
  /\bnpm\s+publish\b/i,
  /\bdrop\s+(?:table|database|index)\b/i,
];

// Helpers ────────────────────────────────────────────────────────────────

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[a-zçğıöşü0-9]+(?:[-_'][a-zçğıöşü0-9]+)*/g) ?? [];
}

function containsAny(text: string, words: string[]): string | null {
  const lower = text.toLowerCase();
  // First pass: multi-word phrases.
  for (const w of words) {
    if (w.includes(' ') && lower.includes(w)) return w;
  }
  // Second pass: token-level match for single words to avoid substring traps
  // (e.g. "remove" matching "removed-by-system").
  const tokens = new Set(tokenize(text));
  for (const w of words) {
    if (!w.includes(' ') && tokens.has(w)) return w;
  }
  return null;
}

// ── Public API ────────────────────────────────────────────────────────────

/**
 * Classify a draft prompt. Empty / whitespace-only input returns a low-
 * confidence accept-edits default — the caller decides whether to apply.
 *
 * Order matters: destructive phrases short-circuit before any edit / read
 * keyword can re-tag the prompt.
 */
export function classifyPromptForMode(text: string): AutoModeRecommendation {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return {
      recommendedMode: 'accept-edits',
      reason: 'Empty draft — defaulting to accept-edits.',
      confidence: 'low',
    };
  }

  for (const phrase of HARD_DESTRUCTIVE_PHRASES) {
    if (phrase.test(trimmed)) {
      return {
        recommendedMode: 'ask',
        reason: `Detected destructive command pattern (${phrase.source}). Each tool will need approval.`,
        confidence: 'high',
      };
    }
  }

  const destructive = containsAny(trimmed, DESTRUCTIVE);
  if (destructive) {
    return {
      recommendedMode: 'ask',
      reason: `Detected destructive intent ("${destructive}"). Each tool will need approval.`,
      confidence: 'high',
    };
  }

  const edit = containsAny(trimmed, EDIT);
  const read = containsAny(trimmed, READ_ONLY);

  // Edit intent wins over read intent when both appear ("read X then refactor Y").
  if (edit) {
    return {
      recommendedMode: 'accept-edits',
      reason: `Detected edit intent ("${edit}"). File edits auto-approve; other tools confirm.`,
      confidence: 'high',
    };
  }

  if (read) {
    return {
      recommendedMode: 'bypass-permissions',
      reason: `Detected read-only intent ("${read}"). Tools auto-approve.`,
      confidence: 'high',
    };
  }

  // No strong signal — accept-edits is the safe middle ground.
  return {
    recommendedMode: 'accept-edits',
    reason: 'No clear intent signal — defaulting to accept-edits.',
    confidence: 'low',
  };
}
