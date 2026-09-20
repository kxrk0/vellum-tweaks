/**
 * Finding a `.vsix`'s snippet files, and deciding who wins a trigger.
 *
 * `parseVscodeSnippets` turns one file into entries; this walks the installed
 * extensions for the files a manifest declares, and merges the result with
 * what the user and the workspace wrote.
 *
 * The `path` in `contributes.snippets[]` is third-party input, so it is
 * resolved and checked to stay inside the extension's own folder — the same
 * care `safeArtifactBase` takes next door with a registry-supplied version,
 * and for the same reason.
 */

import * as path from 'node:path';
import type { SnippetEntry } from '@shared/types';
import { parseVscodeSnippets } from './vscode-snippets';

/** The slice of `InstalledExtension` this needs. */
export interface SnippetSource {
  rootDir: string;
  enabled: boolean;
  manifest?: {
    publisher?: string;
    name?: string;
    contributes?: { snippets?: Array<{ language?: string; path?: string }> };
  };
}

export type ReadFile = (absPath: string) => Promise<string>;

/** Inside the extension's own folder, or null. */
function resolveInside(rootDir: string, declared: string): string | null {
  const abs = path.resolve(rootDir, declared);
  const root = path.resolve(rootDir);
  return abs === root || abs.startsWith(root + path.sep) ? abs : null;
}

/** Every snippet the installed, enabled extensions contribute. */
export async function readExtensionSnippets(
  extensions: readonly SnippetSource[],
  readFile: ReadFile
): Promise<SnippetEntry[]> {
  const out: SnippetEntry[] = [];
  for (const ext of extensions) {
    if (!ext.enabled) continue;
    const declared = ext.manifest?.contributes?.snippets;
    if (!Array.isArray(declared) || declared.length === 0) continue;
    const extensionId = `${ext.manifest?.publisher ?? '?'}.${ext.manifest?.name ?? '?'}`;
    for (const entry of declared) {
      if (!entry?.path) continue;
      const abs = resolveInside(ext.rootDir, entry.path);
      if (!abs) continue;
      let raw: string;
      try {
        raw = await readFile(abs);
      } catch {
        // One unreadable file costs that file, not the list.
        continue;
      }
      out.push(
        ...parseVscodeSnippets(raw, {
          extensionId,
          ...(entry.language ? { language: entry.language } : {}),
        })
      );
    }
  }
  return out;
}

/** What a trigger is, for the purpose of one shadowing another. */
function triggerKey(entry: SnippetEntry): string {
  return `${entry.prefix}\u0000${(entry.scope ?? []).join(',')}`;
}

/**
 * The user's and the workspace's snippets, then the extensions' — minus any
 * extension snippet that would answer to a trigger already taken.
 *
 * At the keyboard the two are indistinguishable: same prefix, same language.
 * A third party must not quietly replace what the user wrote, so the one that
 * was already there stays.
 */
export function mergeSnippets(
  own: readonly SnippetEntry[],
  fromExtensions: readonly SnippetEntry[]
): SnippetEntry[] {
  const taken = new Set(own.map(triggerKey));
  return [...own, ...fromExtensions.filter((e) => !taken.has(triggerKey(e)))];
}
