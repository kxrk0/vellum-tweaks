/**
 * Reading a `.vsix`'s snippet files.
 *
 * `VsixLoader` declares its scope as "STRICTLY themes, grammars, and
 * snippets", and `InstalledExtension.kinds` says in its own doc that it lists
 * the contribution kinds "actually found and registered". For snippets that
 * was half true: the loader pushes `snippets` onto `kinds` whenever the
 * manifest declares any, and nothing ever opened the files.
 * `SnippetStore.list()` — the one reader, behind `/snippets-list` — walks the
 * user and workspace directories and nothing else. So a snippet-carrying
 * extension installed, said on its own row that it contributed snippets, and
 * contributed none.
 *
 * The format here is VSCode's rather than ours, and it is loose in three ways
 * that all turn up in real extensions: `body` and `description` are each a
 * string OR an array of lines, and `prefix` is a string OR several, because
 * one snippet may answer to more than one trigger. The files are also read by
 * VSCode as JSONC, so comments and trailing commas are ordinary.
 *
 * Nothing here throws. These files come from a third party, so a malformed
 * one costs that extension its snippets and not the whole list.
 */

import type { SnippetEntry } from '@shared/types';

export interface SnippetOrigin {
  /** `contributes.snippets[].language`, when the extension declared one. */
  language?: string;
  /** `<publisher>.<name>`, so two extensions can both contribute `for`. */
  extensionId: string;
}

/** One line, or several joined by `sep`. Anything else is nothing. */
function joinLines(value: unknown, sep: string): string | null {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const lines = value.filter((v): v is string => typeof v === 'string');
    return lines.length > 0 ? lines.join(sep) : null;
  }
  return null;
}

/** One trigger, or several. */
function prefixes(value: unknown): string[] {
  if (typeof value === 'string') return value ? [value] : [];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && !!v);
  return [];
}

/**
 * Strip JSONC down to JSON.
 *
 * Line by line, because a `'` or `"` string cannot span a newline — the same
 * reason `shared/strip-comments.ts` works that way, and the same failure it
 * records if you do not: a scanner carrying quote state across lines reads
 * thousands of characters as one string after a single mis-paired quote.
 * Trailing commas go last, once the comments that could hide one are gone.
 */
function jsoncToJson(text: string): string {
  const out: string[] = [];
  let inBlock = false;
  for (const line of text.split('\n')) {
    let result = '';
    let inString = false;
    let i = 0;
    while (i < line.length) {
      const c = line[i]!;
      const next = line[i + 1];
      if (inBlock) {
        if (c === '*' && next === '/') {
          inBlock = false;
          i += 2;
          continue;
        }
        i += 1;
        continue;
      }
      if (inString) {
        result += c;
        if (c === '\\' && next !== undefined) {
          result += next;
          i += 2;
          continue;
        }
        if (c === '"') inString = false;
        i += 1;
        continue;
      }
      if (c === '"') {
        inString = true;
        result += c;
        i += 1;
        continue;
      }
      if (c === '/' && next === '/') break;
      if (c === '/' && next === '*') {
        inBlock = true;
        i += 2;
        continue;
      }
      result += c;
      i += 1;
    }
    out.push(result);
  }
  return out.join('\n').replace(/,(\s*[}\]])/g, '$1');
}

/**
 * Every snippet a VSCode snippet file declares, in this app's own shape.
 *
 * The id names the extension and the trigger, because the merge dedupes by
 * id: two extensions both declaring `for` are two snippets, and a reader
 * should be able to see which one a row came from.
 */
export function parseVscodeSnippets(raw: string, at: SnippetOrigin): SnippetEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsoncToJson(raw));
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];

  const out: SnippetEntry[] = [];
  for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const snippet = value as Record<string, unknown>;
    const body = joinLines(snippet['body'], '\n');
    if (body === null) continue;
    // The NAME is the only human-readable thing left when a snippet carries
    // no description, and `/snippets-list` prints "(no description)" for an
    // empty one — which would be wrong about a snippet that has a name.
    const description = joinLines(snippet['description'], ' ') ?? name;
    for (const prefix of prefixes(snippet['prefix'])) {
      out.push({
        id: `ext:${at.extensionId}:${at.language ?? '*'}:${prefix}`,
        prefix,
        description,
        body,
        source: 'extension',
        ...(at.language ? { scope: [at.language] } : {}),
      });
    }
  }
  return out;
}
