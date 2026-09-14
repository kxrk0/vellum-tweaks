import { memo, useEffect, useRef, useState, type ReactElement } from 'react';
import type { DiffLine } from './chat/diff-preview';
import { pluralKey, useT } from '@/i18n';

/**
 * Renders the (already-parsed) line-by-line diff for a `write_to_file` /
 * `replace_in_file` tool card — a Monaco-flavoured view without ever
 * instantiating Monaco (too heavy to remount per streamed chunk). Parsing
 * lives in `./chat/diff-preview` so the ToolCallCard header can show the
 * same ±line count without re-deriving it.
 */

const PARTIAL_HINT = '⠂ streaming';

// Cap streamed rows. The body auto-scrolls to the tail, so only the last
// screenful is ever visible — rendering every line of a long file on each
// rAF flush rebuilds hundreds of growing DOM nodes and is the main cause of
// write-phase stutter. The full diff is shown (capped separately) once done.
const STREAM_ROW_CAP = 220;

// And cap the SETTLED diff too. The cap above was gated on `streaming`, so
// opening a finished 3000-line write mounted 3000 rows in one commit and the
// click froze the window (user report 2026-09-14). A diff this long is read
// from the top, not the tail, so the settled cut keeps the head and offers
// the rest — the cap is a fold, not a ceiling.
const SETTLED_ROW_CAP = 600;

interface Props {
  /** Pre-parsed diff: the file path + the line buffer. */
  diff: { filePath: string; lines: DiffLine[] };
  /** True while the underlying tool input is still streaming in. */
  streaming: boolean;
}

export const StreamingFilePreview = memo(function StreamingFilePreview({
  diff,
  streaming,
}: Props): ReactElement | null {
  const t = useT();
  const { filePath, lines } = diff;
  const [showAll, setShowAll] = useState(false);

  // While the diff streams in, keep its (capped, scrollable) body pinned to
  // the last line so the newest content stays in view.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!streaming) return;
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length, streaming]);

  if (!filePath && lines.length === 0) return null;

  // Streaming keeps the tail (the newest line is the one being written);
  // settled keeps the head (a file is read from the top).
  const streamOverflow = streaming && lines.length > STREAM_ROW_CAP;
  const settledOverflow = !streaming && !showAll && lines.length > SETTLED_ROW_CAP;
  const shown = streamOverflow
    ? lines.slice(-STREAM_ROW_CAP)
    : settledOverflow
      ? lines.slice(0, SETTLED_ROW_CAP)
      : lines;
  const hiddenCount = streamOverflow ? lines.length - shown.length : 0;
  const restCount = settledOverflow ? lines.length - shown.length : 0;

  return (
    <div className="vlm-streaming-preview">
      {/* Header — the file path anchors the diff; without it it's just a
         pile of additions/removals with no scope. The ±line count lives on
         the tool-card header bar, not here. */}
      <div className="vlm-streaming-preview-head">
        <span className="vlm-streaming-preview-path">{filePath || '…'}</span>
        {streaming && (
          <span className="vlm-streaming-preview-streaming">{PARTIAL_HINT}</span>
        )}
      </div>
      <div ref={bodyRef} className="vlm-streaming-preview-body">
        {hiddenCount > 0 && (
          <div className="vlm-streaming-preview-sep" aria-hidden>
            {`… ${hiddenCount} earlier lines`}
          </div>
        )}
        {shown.map((line, i) => {
          if (line.kind === 'sep') {
            return <div key={i} aria-hidden className="vlm-streaming-preview-sep" />;
          }
          const sigil = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' ';
          return (
            <div key={i} className={`vlm-diff-line is-${line.kind}`} data-sigil={sigil}>
              <span className="vlm-diff-line-no">{line.no ?? ''}</span>
              <span className="vlm-diff-line-sig" aria-hidden>{sigil}</span>
              <span className="vlm-diff-line-text">{line.text || '​'}</span>
            </div>
          );
        })}
        {restCount > 0 && (
          <button
            type="button"
            className="vlm-streaming-preview-more"
            onClick={() => setShowAll(true)}
          >
            {t(pluralKey('card.showMoreLines', restCount), { count: restCount })}
          </button>
        )}
      </div>
    </div>
  );
});
