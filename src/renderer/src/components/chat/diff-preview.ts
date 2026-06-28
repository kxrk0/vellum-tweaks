/**
 * Parsing for the inline `write_to_file` / `replace_in_file` diff preview.
 * Shared so both StreamingFilePreview (renders the lines) and ToolCallCard
 * (shows the ±line count on the header bar) parse the same way.
 *
 *   - `write_to_file` content → every line rendered as an addition (green).
 *   - `replace_in_file` diff   → SEARCH blocks as removals (red), REPLACE
 *     blocks as additions (green); multiple hunks stacked with a separator.
 */

export interface DiffLine {
  /** 1-based line number within its block; null for separator rows. */
  no: number | null;
  /** Display kind. */
  kind: 'add' | 'del' | 'ctx' | 'sep';
  text: string;
}

/** Pull the value of a string field out of a partial JSON object. We do this
 *  manually instead of JSON.parse because the buffer is mid-stream: the
 *  closing `}` and `"` may not have arrived yet, so JSON.parse would throw.
 *
 *  Returns `null` when the field hasn't started, or a string (possibly
 *  truncated) of whatever has been seen so far. Handles `\n`, `\"`, `\\`,
 *  `\t`, `\r`, `\/`, `\uXXXX`; other escapes pass through verbatim. */
function extractStringField(partial: string, field: string): string | null {
  const key = `"${field}"`;
  const keyIdx = partial.indexOf(key);
  if (keyIdx < 0) return null;
  let i = keyIdx + key.length;
  while (i < partial.length && partial[i] !== ':') i++;
  if (i >= partial.length) return null;
  i++; // past ':'
  while (i < partial.length && /\s/.test(partial[i] ?? '')) i++;
  if (partial[i] !== '"') return null;
  i++; // past opening '"'

  const out: string[] = [];
  while (i < partial.length) {
    const ch = partial[i] ?? '';
    if (ch === '"') break; // end of string — JSON closer
    if (ch === '\\' && i + 1 < partial.length) {
      const esc = partial[i + 1];
      switch (esc) {
        case 'n': out.push('\n'); break;
        case 't': out.push('\t'); break;
        case 'r': out.push(''); break; // collapse \r — we use \n only
        case '"': out.push('"'); break;
        case '\\': out.push('\\'); break;
        case '/': out.push('/'); break;
        case 'u': {
          const hex = partial.slice(i + 2, i + 6);
          if (hex.length === 4 && /^[0-9a-fA-F]{4}$/.test(hex)) {
            out.push(String.fromCharCode(parseInt(hex, 16)));
            i += 6;
            continue;
          }
          out.push(esc ?? '');
          break;
        }
        default: out.push(esc ?? '');
      }
      i += 2;
      continue;
    }
    out.push(ch);
    i++;
  }
  return out.join('');
}

/** Build line buffer for an all-additions preview (write_to_file). */
function buildAddLines(content: string): DiffLine[] {
  return content.split('\n').map((text, idx) => ({ no: idx + 1, kind: 'add' as const, text }));
}

/** Parse a Cline-style SEARCH/REPLACE diff into a red/green line buffer.
 *  Permissive about the marker fences so partial streams render incrementally. */
function buildReplaceLines(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  const hunks = diff.split(/^>>>>>>>\s*REPLACE\s*$/m);
  let hunkIdx = 0;
  for (const hunk of hunks) {
    if (!hunk.trim()) continue;
    if (hunkIdx > 0) {
      out.push({ no: null, kind: 'sep', text: '' });
    }
    hunkIdx++;

    const startMatch = hunk.match(/^<<<<<<<\s*SEARCH\s*\n?/m);
    const fenceIdx = hunk.search(/^=======\s*$/m);
    let searchPart = '';
    let replacePart = '';

    if (startMatch && fenceIdx >= 0) {
      const after = hunk.slice((startMatch.index ?? 0) + startMatch[0].length);
      const fenceLocal = after.search(/^=======\s*$/m);
      if (fenceLocal >= 0) {
        searchPart = after.slice(0, fenceLocal).replace(/\n$/, '');
        const restStart =
          fenceLocal + after.slice(fenceLocal).match(/^=======\s*\n?/m)![0].length;
        replacePart = after.slice(restStart);
      } else {
        searchPart = after;
      }
    } else if (startMatch) {
      // Mid-stream: only SEARCH started, no fence yet.
      searchPart = hunk.slice((startMatch.index ?? 0) + startMatch[0].length);
    } else {
      // Free text outside any block — render as context.
      out.push(...hunk.split('\n').map((text, i) => ({ no: i + 1, kind: 'ctx' as const, text })));
      continue;
    }

    const searchLines = searchPart.split('\n');
    const replaceLines = replacePart.split('\n');

    let lineNo = 1;
    for (const t of searchLines) {
      out.push({ no: lineNo++, kind: 'del', text: t });
    }
    lineNo = 1;
    for (const t of replaceLines) {
      if (!t && replaceLines.length > 0 && replaceLines[replaceLines.length - 1] === t) {
        // Trailing empty line from a trailing newline — skip the blank row.
        continue;
      }
      out.push({ no: lineNo++, kind: 'add', text: t });
    }
  }
  return out;
}

/** Resolve `{ filePath, lines }` from whichever input source is current —
 *  the final parsed input (tool execute returned) or the still-streaming
 *  partial-JSON buffer. */
export function parseDiffPreview(
  toolName: 'write_to_file' | 'replace_in_file',
  finalInput: Record<string, unknown> | undefined,
  partialJson: string | undefined
): { filePath: string; lines: DiffLine[] } {
  let filePath = '';
  let body = '';
  if (finalInput) {
    filePath = (finalInput['path'] as string | undefined) ?? '';
    body = String(finalInput[toolName === 'write_to_file' ? 'content' : 'diff'] ?? '');
  } else if (partialJson) {
    filePath = extractStringField(partialJson, 'path') ?? '';
    body = extractStringField(partialJson, toolName === 'write_to_file' ? 'content' : 'diff') ?? '';
  }
  if (!body) return { filePath, lines: [] };
  return { filePath, lines: toolName === 'write_to_file' ? buildAddLines(body) : buildReplaceLines(body) };
}

/** Count added / removed lines in a parsed diff. */
export function countDiff(lines: readonly DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.kind === 'add') added++;
    else if (l.kind === 'del') removed++;
  }
  return { added, removed };
}
