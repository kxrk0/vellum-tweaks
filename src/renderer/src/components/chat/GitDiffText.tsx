import { useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquarePlus, X } from 'lucide-react';
import { anchorDiffLines, anchorKey, type DiffLineAnchor } from '@/lib/diff-anchor';
import { t } from '@/i18n';

/**
 * GitDiffText — colourises a raw unified-diff string (git diff / git show
 * output): +lines green, -lines red, @@ hunk headers accented, file/index
 * headers dimmed. Shared by the git_diff/git_show tool cards and the
 * turn-level Review Changes overlay. Long diffs cap behind a one-click
 * expand. Reuses the vlm-tool-diff-* CSS.
 *
 * With `review`, every content line becomes commentable: hover reveals an
 * add-note affordance, saved notes render under their line, and the caller
 * collects them (keyed by file:line so a diff refresh keeps them attached).
 */

const MAX_LINES = 400;

export interface DiffNote {
  anchor: DiffLineAnchor;
  /** The diff line the note is about, verbatim. */
  code: string;
  text: string;
}

export interface DiffReviewNotes {
  notes: ReadonlyMap<string, DiffNote>;
  onSave: (key: string, note: DiffNote) => void;
  onRemove: (key: string) => void;
}

function diffLineClass(line: string): string {
  if (line.startsWith('@@')) return 'vlm-tool-diff-line-hunk';
  // Meta headers (file/index/mode) — dim, before the +++/--- check so those
  // marker lines don't read as additions/deletions.
  if (/^(diff --git |index |--- |\+\+\+ |new file|deleted file|similarity |rename |old mode|new mode|Binary )/.test(line)) {
    return 'vlm-tool-diff-line-context';
  }
  if (line.startsWith('+')) return 'vlm-tool-diff-line-add';
  if (line.startsWith('-')) return 'vlm-tool-diff-line-del';
  return 'vlm-tool-diff-line-context';
}

export function GitDiffText({ text, review }: { text: string; review?: DiffReviewNotes }) {
  const [expanded, setExpanded] = useState(false);
  const [composingAt, setComposingAt] = useState<number | null>(null);
  const lines = useMemo(() => text.replace(/\n$/, '').split('\n'), [text]);
  const anchors = useMemo(() => (review ? anchorDiffLines(lines) : []), [lines, review]);
  const truncated = lines.length > MAX_LINES && !expanded;
  const shown = truncated ? lines.slice(0, MAX_LINES) : lines;
  const hidden = lines.length - MAX_LINES;

  return (
    <div className="vlm-tool-diff-block" aria-label="Diff">
      <pre>
        {shown.map((line, i) => {
          const anchor = anchors[i];
          const key = anchor?.commentable ? anchorKey(anchor) : null;
          const note = key ? review?.notes.get(key) : undefined;
          return (
            <div key={i}>
              <div className={diffLineClass(line)}>
                {line || ' '}
                {review && anchor?.commentable && !note && composingAt !== i && (
                  <button
                    type="button"
                    className="vlm-diff-note-add"
                    onClick={() => setComposingAt(i)}
                    title={t('review.addNote')}
                    aria-label={t('review.addNote')}
                  >
                    <MessageSquarePlus size={10} strokeWidth={2} />
                  </button>
                )}
              </div>
              {review && composingAt === i && anchor && key && (
                <NoteComposer
                  onCancel={() => setComposingAt(null)}
                  onSave={(value) => {
                    review.onSave(key, { anchor, code: line, text: value });
                    setComposingAt(null);
                  }}
                />
              )}
              {review && note && key && (
                <div className="vlm-diff-note">
                  <span className="vlm-diff-note-text">{note.text}</span>
                  <button
                    type="button"
                    className="vlm-diff-note-remove"
                    onClick={() => review.onRemove(key)}
                    title={t('review.removeNote')}
                    aria-label={t('review.removeNote')}
                  >
                    <X size={9} strokeWidth={2.5} />
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {truncated && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="vlm-tool-diff-line-context vlm-tool-diff-more"
          >
            {'  '}… show {hidden} more line{hidden !== 1 ? 's' : ''}
          </button>
        )}
      </pre>
    </div>
  );
}

function NoteComposer({ onSave, onCancel }: { onSave: (text: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState('');
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="vlm-diff-note is-composing">
      <input
        ref={ref}
        className="vlm-diff-note-input"
        value={value}
        placeholder={t('review.notePlaceholder')}
        aria-label={t('review.notePlaceholder')}
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          // The overlay's own Escape handler would close the whole review.
          e.stopPropagation();
          if (e.key === 'Enter' && value.trim()) {
            e.preventDefault();
            onSave(value.trim());
          } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
        }}
        onBlur={() => {
          if (!value.trim()) onCancel();
        }}
      />
    </div>
  );
}
