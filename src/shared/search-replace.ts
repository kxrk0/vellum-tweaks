/**
 * SEARCH/REPLACE blocks: ONE parser, for both sides of the boundary.
 *
 * There were two. This one, which the edit tool uses, accepts markers of FIVE
 * or more characters and takes `<<<<<<< REPLACE` as a divider — gpt-oss:120b
 * sends six of each, and a model that has seen the self-naming opener and
 * closer reasons its way to the self-naming middle. The renderer's diff
 * preview had its own, which required exactly seven.
 *
 * So a tolerant parse applied the edit and the preview, finding no divider it
 * recognised, read the whole hunk as the SEARCH side: every line a deletion,
 * no line an addition. "Add background music loading" was drawn entirely red
 * and labelled `+0 -10` (user screenshots, 2026-09-19), which is why this
 * lives in `shared` and not in either of them.
 */

export interface SearchReplaceBlock {
  search: string;
  replace: string;
}

/**
 * Line-ending handling for edits.
 *
 * On Windows with `core.autocrlf=true` — the default for most checkouts — every
 * source file on disk is CRLF, while the model writes SEARCH blocks with plain
 * \n. The result was silent and selective: a single-line SEARCH still matched
 * (the \r sits at the end, outside the needle), but a MULTI-line one never did,
 * because the file's interior \r\n could not match the needle's \n. Neither the
 * literal `includes` nor the whitespace-tolerant fallback (which splits on \n
 * and leaves a trailing \r on every line) could see it, so the tool fell through
 * to the paid fast-model re-anchor and usually still failed.
 *
 * Every comparison therefore happens in normalised (\n) space, and the file is
 * written back in the style it already had — so a Windows repo does not get a
 * whole-file diff the first time the agent touches it.
 */
export function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/** The dominant ending in a file. A file with no newline at all counts as \n. */
export function detectEol(text: string): '\n' | '\r\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

/** Restore an ending after edits were computed in normalised space. */
export function applyEol(text: string, eol: '\n' | '\r\n'): string {
  return eol === '\n' ? normalizeEol(text) : normalizeEol(text).replace(/\n/g, '\r\n');
}

// Five or more marker characters, not seven. gpt-oss:120b sent `<<<<<< SEARCH`,
// `======` and `>>>>>> REPLACE` — six each — and every one was refused with a
// message about a missing marker that was, to the eye, right there (eval
// 2026-09-02: four of its eight faults that day). Five keeps a Markdown
// `====` title underline from reading as a divider.
/**
 * The replacement's trailing newline belongs to the CLOSING MARKER, not to the
 * replacement — which is why it is captured and then stripped rather than
 * required.
 *
 * Written as `([\s\S]*?)\n>{5,}` it demanded a newline between the replacement
 * and the marker, and the divider's own newline had already been consumed. So
 * `=======` followed straight by `>>>>>>> REPLACE` — an EMPTY replacement,
 * which is how you delete lines — could never match, and the diagnosis it fell
 * through to told the model its markers were out of order when all three were
 * present, in order, each alone on its line (one of the three parse failures
 * in this machine's archive). Removing text was not expressible at all; the
 * only way out was to rewrite the file with `write_to_file`.
 *
 * `((?:[\s\S]*?\n)??)` matches the replacement INCLUDING its terminator, or
 * nothing. `dropFinalNewline` puts back the old meaning for every block that
 * had one, so a replacement ending in a deliberate blank line keeps it.
 */
const SR_BLOCK_RE = /<{5,}[ \t]*SEARCH\n([\s\S]*?)\n(?:={5,}|<{5,}[ \t]*REPLACE)\n((?:[\s\S]*?\n)??)>{5,}[ \t]*REPLACE/g;

const dropFinalNewline = (s: string): string => (s.endsWith('\n') ? s.slice(0, -1) : s);

/**
 * A diff that closed its block with a second `=======` instead of
 * `>>>>>>> REPLACE` (observed 2026-09-13 on a .gitignore edit). Only the
 * closing marker names the operation, so a model that has written the divider
 * once reaches for it again — and the position is unambiguous: with no REPLACE
 * closer anywhere and two or more dividers, the LAST divider is the closer.
 * Bounded on purpose: one rewrite, only when nothing else could have meant it.
 */
function closeWithTrailingDivider(d: string): string {
  if (/^>{5,}[ \t]*REPLACE[ \t]*$/m.test(d)) return d;
  const lines = d.split('\n');
  const dividers = lines
    .map((l, i) => (/^[ \t]*={5,}[ \t]*$/.test(l) ? i : -1))
    .filter((i) => i >= 0);
  if (dividers.length < 2) return d;
  lines[dividers[dividers.length - 1]!] = '>>>>>>> REPLACE';
  return lines.join('\n');
}

export function parseSearchReplace(diff: string): SearchReplaceBlock[] {
  const blocks: SearchReplaceBlock[] = [];
  const normalized = closeWithTrailingDivider(normalizeEol(diff));
  SR_BLOCK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SR_BLOCK_RE.exec(normalized)) !== null) {
    blocks.push({ search: m[1] ?? '', replace: dropFinalNewline(m[2] ?? '') });
  }
  return blocks;
}

/**
 * The text past the last COMPLETE block, when a block began there and never
 * finished.
 *
 * A cut inside the FIRST block parses to nothing and fails loudly. Put the
 * same cut one block later and it stops failing: the parser returns the blocks
 * it could read, the caller applies them and reports success, and the
 * unfinished one is gone — no error, no note. The model asked for two changes
 * and was told it got them.
 *
 * This codebase has twice decided that is worse than an error: `search_files`
 * reports its caps rather than truncating in silence, and `replace_in_file`
 * already refuses the WHOLE call when any block fails to MATCH, nothing
 * applied. A block that never finished arriving earns the same answer as one
 * that could not be matched.
 *
 * Only a SEARCH opener counts. Models narrate after a diff, and a sentence is
 * not an unfinished block. A diff that parsed to NOTHING returns null too:
 * `diagnoseSearchReplace` owns that case and says more about it than this
 * could, and two mechanisms for one message is the duplication to avoid.
 */
export function unfinishedTail(diff: string): string | null {
  const normalized = closeWithTrailingDivider(normalizeEol(diff));
  SR_BLOCK_RE.lastIndex = 0;
  let end = -1;
  let m: RegExpExecArray | null;
  while ((m = SR_BLOCK_RE.exec(normalized)) !== null) end = m.index + m[0].length;
  if (end < 0) return null;
  const tail = normalized.slice(end);
  const began = tail.split('\n').some((l) => SR_OPEN_LINE.test(l));
  return began ? tail.trim() : null;
}

const SR_OPEN_LINE = /^[ \t]*<{5,}[ \t]*SEARCH[ \t]*$/;
const SR_CLOSE_LINE = /^[ \t]*>{5,}[ \t]*REPLACE[ \t]*$/;

/**
 * A diff with no `=======` at all, where `>>>>>>> REPLACE` was used as the
 * divider — the other shape the same model sends:
 *
 *   <<<<<<< SEARCH        <<<<<<< SEARCH
 *   old                   old
 *   >>>>>>> REPLACE       >>>>>>> REPLACE
 *   new                   new
 *   (end of diff)         >>>>>>> REPLACE
 *
 * The position is unambiguous in both: whatever follows the first REPLACE
 * marker of a block is the replacement, up to the next opener or a closing
 * REPLACE marker. Only tried when the strict parse found nothing; a segment
 * with no replacement text is reported, not guessed at.
 */
/** ` ctx` / `-old` / `+new` lines → the block they describe; null unless every
 *  line is prefixed and at least one changes. */
export function unifiedBodyToBlock(lines: readonly string[]): SearchReplaceBlock | null {
  const body = [...lines];
  while (body.length > 0 && body[body.length - 1]!.trim() === '') body.pop();
  if (body.length === 0) return null;
  let changed = 0;
  const search: string[] = [];
  const replace: string[] = [];
  for (const line of body) {
    const tag = line[0];
    if (tag === ' ') { search.push(line.slice(1)); replace.push(line.slice(1)); }
    else if (tag === '-') { search.push(line.slice(1)); changed++; }
    else if (tag === '+') { replace.push(line.slice(1)); changed++; }
    else return null;
  }
  if (changed === 0 || search.length === 0) return null;
  return { search: search.join('\n'), replace: replace.join('\n') };
}

export function recoverSearchReplace(diff: string): { blocks: SearchReplaceBlock[]; skipped: number } {
  const lines = normalizeEol(diff).split('\n');
  const blocks: SearchReplaceBlock[] = [];
  let skipped = 0;
  let i = 0;
  while (i < lines.length) {
    if (!SR_OPEN_LINE.test(lines[i]!)) { i++; continue; }
    i++;
    const search: string[] = [];
    while (i < lines.length && !SR_CLOSE_LINE.test(lines[i]!) && !SR_OPEN_LINE.test(lines[i]!)) search.push(lines[i++]!);
    if (i >= lines.length || !SR_CLOSE_LINE.test(lines[i]!)) { skipped++; continue; }
    i++; // the REPLACE marker standing in for the divider
    const replace: string[] = [];
    while (i < lines.length && !SR_CLOSE_LINE.test(lines[i]!) && !SR_OPEN_LINE.test(lines[i]!)) replace.push(lines[i++]!);
    if (i < lines.length && SR_CLOSE_LINE.test(lines[i]!)) i++;
    while (replace.length > 0 && replace[replace.length - 1]!.trim() === '') replace.pop();
    if (replace.length === 0) {
      // gpt-oss:20b writes a unified-diff BODY between the markers — ` ctx`,
      // `-old`, `+new` — with no divider and nothing after the closer (eval
      // 2026-09-05, twice in one run). The two sides are derivable exactly.
      const asDiff = unifiedBodyToBlock(search);
      if (asDiff) { blocks.push(asDiff); continue; }
    }
    if (search.length === 0 || replace.length === 0) { skipped++; continue; }
    blocks.push({ search: search.join('\n'), replace: replace.join('\n') });
  }
  return { blocks, skipped };
}
