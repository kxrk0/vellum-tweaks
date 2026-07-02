import { findSecrets, type SecretHit } from '../privacy/redactor';

/**
 * Pre-commit secret gate — pure helpers shared by git_commit (and testable
 * without the git toolchain).
 */

/** The lines a diff ADDS, reconstructed as plain text. `+++` file headers are
 *  skipped; the leading `+` is stripped so multi-line secrets (PEM blocks)
 *  reassemble across consecutive added lines. */
export function addedDiffLines(diff: string): string {
  return diff
    .split('\n')
    .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
    .map((l) => l.slice(1))
    .join('\n');
}

export interface StagedSecretScan {
  hits: SecretHit[];
  /** Human-readable refusal for the model when hits exist. */
  message: string;
}

export function scanStagedDiffForSecrets(diff: string): StagedSecretScan {
  const hits = findSecrets(addedDiffLines(diff));
  if (hits.length === 0) return { hits, message: '' };
  const kinds = [...new Set(hits.map((h) => h.kind))].join(', ');
  return {
    hits,
    message:
      `Commit blocked: the staged changes ADD what looks like real credentials ` +
      `(${kinds} — ${hits.length} match${hits.length === 1 ? '' : 'es'}, e.g. "${hits[0]!.sample}"). ` +
      `Move the value to an environment variable or a .gitignored .env file, restage, and retry. ` +
      `If this is a false positive, ask the user to commit manually.`,
  };
}
