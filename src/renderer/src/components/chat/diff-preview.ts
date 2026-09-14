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

/** The path and the ± counts of a file-mutation call. */
export interface DiffMeta {
  filePath: string;
  added: number;
  removed: number;
}

/** The shape `diffMetaOf` needs — a tool call, structurally. */
interface DiffSource {
  name: string;
  finalInput?: Record<string, unknown> | undefined;
  partialJson?: string | undefined;
}

/** Lines in a decoded string, the way `buildAddLines` counts them. */
function lineCount(content: string): number {
  if (!content) return 0;
  let n = 1;
  for (let i = 0; i < content.length; i++) if (content.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * Lines of a JSON string field, counted IN the encoded buffer.
 *
 * The escape handling mirrors `extractStringField` exactly — that is what
 * makes the count equal to the one the parsed preview would produce — but
 * nothing is decoded and nothing is allocated.
 */
function countEncodedLines(partial: string, field: string): number {
  const key = `"${field}"`;
  const keyIdx = partial.indexOf(key);
  if (keyIdx < 0) return 0;
  let i = keyIdx + key.length;
  while (i < partial.length && partial[i] !== ':') i++;
  if (i >= partial.length) return 0;
  i++;
  while (i < partial.length && /\s/.test(partial[i] ?? '')) i++;
  if (partial[i] !== '"') return 0;
  i++;

  let chars = 0;
  let newlines = 0;
  while (i < partial.length) {
    const code = partial.charCodeAt(i);
    if (code === 34) break; // closing quote
    if (code === 92 && i + 1 < partial.length) {
      const esc = partial[i + 1];
      if (esc === 'n') newlines++;
      // `\r` decodes to nothing; every other escape is exactly one character.
      if (esc !== 'r') chars++;
      if (esc === 'u') {
        const hex = partial.slice(i + 2, i + 6);
        if (hex.length === 4 && /^[0-9a-fA-F]{4}$/.test(hex)) {
          if (parseInt(hex, 16) === 10) newlines++;
          i += 6;
          continue;
        }
      }
      i += 2;
      continue;
    }
    chars++;
    i++;
  }
  return chars === 0 ? 0 : newlines + 1;
}

/**
 * A write's path and ± counts WITHOUT building a line per line of the file.
 *
 * Three surfaces want those two integers on every frame of a streaming write
 * — the card header's counter, the run step's `+21 −3`, and the turn's files
 * card — and all three used to get them by parsing the whole payload into one
 * object per line. Measured on a 1200-line write (51 KB): 1.21 ms per caller
 * per frame, 177 ms of main thread across the three over one 2 s stream, and
 * linear in file size, so a 200 KB write spent the entire frame budget on a
 * number. Counting alone is 7 ms for the same stream (user report
 * 2026-09-14: "bazı toolları kullanırken kasma").
 *
 * A replace diff is a diff and not a file — bounded by the edit, not by the
 * file it edits — so it keeps the parsing path and stays exact.
 */
export function diffMetaOf(tool: DiffSource): DiffMeta | null {
  if (tool.name === 'write_to_file') {
    const filePath = tool.finalInput
      ? ((tool.finalInput['path'] as string | undefined) ?? '')
      : (extractStringField(tool.partialJson ?? '', 'path') ?? '');
    if (tool.finalInput) {
      const content = tool.finalInput['content'];
      return { filePath, added: typeof content === 'string' ? lineCount(content) : 0, removed: 0 };
    }
    return { filePath, added: countEncodedLines(tool.partialJson ?? '', 'content'), removed: 0 };
  }

  if (tool.name === 'replace_in_file') {
    const { filePath, lines } = parseDiffPreview('replace_in_file', tool.finalInput, tool.partialJson);
    const { added, removed } = countDiff(lines);
    return { filePath, added, removed };
  }

  if (tool.name === 'multi_edit_file') {
    const input = tool.finalInput;
    if (!input) return null;
    const edits = Array.isArray(input['edits']) ? (input['edits'] as Array<Record<string, unknown>>) : [];
    if (edits.length === 0) return null;
    let added = 0;
    let removed = 0;
    for (const edit of edits) {
      removed += typeof edit['old'] === 'string' ? lineCount(edit['old']) : 0;
      added += typeof edit['new'] === 'string' ? lineCount(edit['new']) : 0;
    }
    return { filePath: typeof input['path'] === 'string' ? input['path'] : '', added, removed };
  }

  return null;
}
