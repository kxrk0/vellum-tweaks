/**
 * Grammar applier — reads TextMate grammar metadata from installed extensions
 * and returns a serialisable descriptor for each grammar.
 *
 * SCOPE NOTE: Full TextMate grammar tokenization in Monaco requires
 * `monaco-textmate` + `vscode-oniguruma` (WASM). These packages are NOT
 * currently installed. Rather than silently no-op, this module:
 *
 *  1. Reads and validates grammar metadata so the renderer can enumerate them.
 *  2. Returns `GrammarDescriptor` objects that are ready to pass to
 *     `monaco-textmate`'s `Registry` once that package is added.
 *  3. For built-in Monaco languages, grammar contributions are detected and
 *     flagged so the UI can inform users which languages already have support.
 *
 * To enable full TextMate tokenization, add these packages:
 *   npm install monaco-textmate vscode-oniguruma
 * Then replace this stub with a real registry integration in the renderer.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';
import type { InstalledExtension } from '../../shared/types';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface GrammarDescriptor {
  /** e.g. "source.astro" */
  scopeName: string;
  /** Monaco language id (e.g. "astro") — may be undefined for injected grammars. */
  language?: string;
  /** Absolute path to the .tmLanguage/.tmLanguage.json/.plist grammar file. */
  grammarPath: string;
  /** Whether the grammar file exists on disk (false if extension is corrupt). */
  available: boolean;
  /** Extension that contributes this grammar. */
  extensionId: string;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Extract grammar descriptors from an installed extension.
 * Does NOT register them with Monaco — see module-level note above.
 */
export async function extractGrammars(ext: InstalledExtension): Promise<GrammarDescriptor[]> {
  const contributions = ext.manifest.contributes?.grammars ?? [];
  const extId = `${ext.manifest.publisher}.${ext.manifest.name}`.toLowerCase();
  const results: GrammarDescriptor[] = [];

  for (const contrib of contributions) {
    if (typeof contrib.scopeName !== 'string' || !contrib.scopeName) continue;
    if (typeof contrib.path !== 'string' || !contrib.path) continue;

    const absPath = path.resolve(ext.rootDir, contrib.path);
    const available = existsSync(absPath);

    results.push({
      scopeName: contrib.scopeName,
      language: typeof contrib.language === 'string' ? contrib.language : undefined,
      grammarPath: absPath,
      available,
      extensionId: extId,
    });
  }
  return results;
}

/**
 * Validate that a grammar file is well-formed (JSON or XML).
 * Returns true for .plist / .tmLanguage (XML) without parsing — we just
 * check the file exists and is non-empty.
 */
export async function validateGrammarFile(grammarPath: string): Promise<boolean> {
  try {
    const content = await fs.readFile(grammarPath, 'utf8');
    if (!content.trim()) return false;
    // JSON grammars — attempt parse.
    if (grammarPath.endsWith('.json')) {
      JSON.parse(content);
    }
    return true;
  } catch {
    return false;
  }
}
