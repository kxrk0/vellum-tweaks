/**
 * Streaming-markdown block splitter.
 *
 * During streaming, re-parsing the WHOLE accumulated text through
 * ReactMarkdown on every emit is O(n) per frame → O(n²) per turn; long
 * answers visibly drop frames near the end. Completed markdown blocks never
 * change once the stream has moved past them, so we split the text at the
 * last block boundary — the final blank line OUTSIDE any fenced code block —
 * and let the caller render the stable prefix through a memoized component
 * (parsed only when a new block completes) while only the small streaming
 * tail re-parses per emit.
 *
 * Splitting at a blank line is safe for CommonMark blocks: paragraphs,
 * headings, fences and quotes are independent across blank lines, and an
 * ordered-list item that lands at the start of the tail still renders with
 * its real number (`3. foo` → <ol start="3">). The one visible artefact —
 * a loose list briefly rendering as two adjacent lists until the stream
 * settles — is cosmetic and resolves on the final non-streaming render.
 */

export interface MarkdownSplit {
  /** Completed blocks — ends with the blank-line separator when non-empty. */
  stable: string;
  /** The still-streaming final block. */
  tail: string;
}

const FENCE_RE = /^(\s{0,3})(`{3,}|~{3,})/;

export function splitMarkdownStable(text: string): MarkdownSplit {
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let lastBoundary = -1;

  let lineStart = 0;
  while (lineStart <= text.length) {
    const nl = text.indexOf('\n', lineStart);
    const lineEnd = nl === -1 ? text.length : nl;
    const line = text.slice(lineStart, lineEnd);

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[2]!;
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0]!;
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        inFence = false;
      }
    } else if (!inFence && line.trim() === '' && nl !== -1) {
      // Blank line outside a fence — the char AFTER the newline is a block
      // boundary candidate. Skip leading blanks (boundary at position 0
      // gains nothing).
      if (nl + 1 < text.length && text.slice(0, lineStart).trim() !== '') {
        lastBoundary = nl + 1;
      }
    }

    if (nl === -1) break;
    lineStart = nl + 1;
  }

  if (lastBoundary <= 0) return { stable: '', tail: text };
  return { stable: text.slice(0, lastBoundary), tail: text.slice(lastBoundary) };
}
