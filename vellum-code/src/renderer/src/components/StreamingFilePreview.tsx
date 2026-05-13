import { useEffect, useRef, type ReactElement } from 'react';
import type { DiffLine } from './chat/diff-preview';

/**
 * Renders the (already-parsed) line-by-line diff for a `write_to_file` /
 * `replace_in_file` tool card — a Monaco-flavoured view without ever
 * instantiating Monaco (too heavy to remount per streamed chunk). Parsing
 * lives in `./chat/diff-preview` so the ToolCallCard header can show the
 * same ±line count without re-deriving it.
 */

const PARTIAL_HINT = '⠂ streaming';

interface Props {
  /** Pre-parsed diff: the file path + the line buffer. */
  diff: { filePath: string; lines: DiffLine[] };
  /** True while the underlying tool input is still streaming in. */
  streaming: boolean;
}

export function StreamingFilePreview({ diff, streaming }: Props): ReactElement | null {
  const { filePath, lines } = diff;

  // While the diff streams in, keep its (capped, scrollable) body pinned to
  // the last line so the newest content stays in view.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!streaming) return;
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length, streaming]);

  if (!filePath && lines.length === 0) return null;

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
        {lines.map((line, i) => {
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
      </div>
    </div>
  );
}
