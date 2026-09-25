import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useT } from '@/i18n';
import type { NumberedHunkLine } from '@shared/hunk-split';
import { noteKey, useReviewNotes, type ReviewNote } from '@/stores/review-notes';

/**
 * A diff the user can write on.
 *
 * Every line is a place for a note: click it, or reach it with the arrow keys
 * and press Enter. The note sits under the line it is about, marked by the
 * same 2px ink rule the line gains, and waits in `useReviewNotes` until the
 * panel sends every note to the agent as one review. One tab stop for the
 * whole block — a 300-line diff is not 300 stops.
 */
export function AnnotatedDiff({ scope, path, lines }: { scope: string; path: string; lines: NumberedHunkLine[] }) {
  const tt = useT();
  const notes = useReviewNotes((s) => s.notes);
  const setNote = useReviewNotes((s) => s.setNote);
  const removeNote = useReviewNotes((s) => s.removeNote);
  const [active, setActive] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const baseId = useId();
  const listRef = useRef<HTMLDivElement>(null);

  const cite = (l: NumberedHunkLine): Pick<ReviewNote, 'scope' | 'path' | 'line' | 'removed'> =>
    l.kind === 'del'
      ? { scope, path, line: l.oldLine ?? 0, removed: true }
      : { scope, path, line: l.newLine ?? 0, removed: false };

  const save = (i: number, text: string): void => {
    const l = lines[i];
    if (l) setNote({ ...cite(l), code: l.text, text });
    setEditing(null);
    listRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (editing !== null || lines.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => Math.min(lines.length - 1, Math.max(0, (a ?? (step > 0 ? -1 : lines.length)) + step)));
    } else if (e.key === 'Enter' && active !== null) {
      e.preventDefault();
      setEditing(active);
    }
  };

  return (
    <div
      ref={listRef}
      className="vlm-changes-diff vlm-changes-diff--notes"
      role="listbox"
      tabIndex={0}
      aria-label={tt('review.linesLabel', { path })}
      aria-activedescendant={active !== null ? `${baseId}-${active}` : undefined}
      onKeyDown={onKeyDown}
    >
      {lines.map((l, i) => {
        const key = noteKey(cite(l));
        const note = notes[key];
        return (
          <div key={i}>
            <div
              id={`${baseId}-${i}`}
              role="option"
              aria-selected={active === i}
              className={[
                'vlm-changes-row',
                l.kind === 'add' ? 'vlm-changes-line-add' : l.kind === 'del' ? 'vlm-changes-line-del' : '',
                note ? 'has-note' : '',
                active === i ? 'is-active' : '',
              ].join(' ')}
              onClick={() => {
                setActive(i);
                setEditing(i);
              }}
            >
              {l.text || ' '}
            </div>
            {editing === i ? (
              <NoteEditor
                initial={note?.text ?? ''}
                onSave={(text) => save(i, text)}
                onCancel={() => {
                  setEditing(null);
                  listRef.current?.focus();
                }}
              />
            ) : note ? (
              <div className="vlm-changes-note">
                <button type="button" className="vlm-changes-note-text" onClick={() => setEditing(i)}>
                  {note.text}
                </button>
                <button
                  type="button"
                  className="vlm-changes-hunk-btn"
                  title={tt('review.noteRemove')}
                  aria-label={tt('review.noteRemove')}
                  onClick={() => removeNote(key)}
                >
                  <X size={11} strokeWidth={2} aria-hidden />
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function NoteEditor({ initial, onSave, onCancel }: { initial: string; onSave(text: string): void; onCancel(): void }) {
  const tt = useT();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initial);
  // Enter and Escape each settle the note once; the blur that follows the
  // unmount must not settle it a second time — after Escape, that would save
  // what was just cancelled.
  const settled = useRef(false);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="vlm-changes-note is-editing">
      <textarea
        ref={ref}
        className="vlm-changes-note-input"
        rows={2}
        value={text}
        placeholder={tt('review.notePlaceholder')}
        aria-label={tt('review.notePlaceholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            settled.current = true;
            onSave(text);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            settled.current = true;
            onCancel();
          }
        }}
        onBlur={() => {
          if (!settled.current) onSave(text);
        }}
      />
    </div>
  );
}
