import { useState } from 'react';
import { ChevronRight, Undo2 } from 'lucide-react';
import { pluralKey, useT } from '@/i18n';
import { peekFile } from '@/lib/file-peek';
import { openReviewChanges } from '@/lib/open-changes';
import { undoOnce } from '@/lib/undo-redo';
import { toast } from '@/lib/toast';
import { useChatSessions } from '@/stores/chat-sessions';

export interface ChangedFile {
  path: string;
  added: number;
  removed: number;
}

/**
 * The closing receipt of a turn that changed files: the count, the diff stat,
 * and the two things to do about it.
 *
 * ONE ROW (user call 2026-09-14, with the reference): the head used to carry a
 * 30px icon tile and the file list was always open beneath it, so a two-line
 * fact arrived as a block four rows tall. The list is still here — it is what
 * the row opens. Undo is the same walk `/undo` takes; Review opens the changes
 * overlay.
 */
/**
 * How many rows the card shows before it stops.
 *
 * A turn that touched sixty-six files drew sixty-six rows and pushed the
 * composer off the screen — the card stopped being a summary and became the
 * transcript (user screenshot 2026-09-14). Five is enough to see WHAT kind of
 * files moved; the count in the head already says how many, and Review opens
 * all of them.
 */
const ROWS_SHOWN = 5;

export function TurnFilesCard({ files, edited }: { files: ChangedFile[]; edited: boolean }) {
  const tt = useT();
  const [busy, setBusy] = useState(false);
  /** Whether the list is open at all, and whether it shows past the cap. */
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  const title = tt(pluralKey(edited ? 'turn.card.edited' : 'turn.card.created', files.length), { count: files.length });
  const shown = showAll ? files : files.slice(0, ROWS_SHOWN);
  const hidden = files.length - shown.length;

  const undo = async (): Promise<void> => {
    const chatId = useChatSessions.getState().activeChatId;
    if (!chatId || busy) return;
    setBusy(true);
    try {
      const r = await undoOnce(chatId);
      if (r.ok) {
        toast.success(tt('turn.undone', { count: r.restored }));
        // A rewind that could not write every file is not a clean undo, and
        // the count alone reads as one.
        if (r.failed > 0) toast.error(tt('turn.undonePartial', { count: r.failed }));
      }
      else toast.info(tt('turn.nothingToUndo'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`vlm-turn-card vlm-turn-receipt${expanded ? ' is-open' : ''}`}>
      <div className="vlm-turn-card-head">
        {/* The whole left side is the fold: a summary you can open is one
            control, not a label with a chevron parked beside it. */}
        <button
          type="button"
          className="vlm-turn-card-summary"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          <span className="vlm-turn-card-title">{title}</span>
          <span className="vlm-turn-card-sum">
            <span className="vlm-run-diffstat-add">+{added}</span>{' '}
            <span className="vlm-run-diffstat-del">−{removed}</span>
          </span>
          <ChevronRight className="vlm-turn-card-chev" strokeWidth={2} aria-hidden />
        </button>
        <span className="vlm-turn-card-acts">
          <button type="button" onClick={() => void undo()} disabled={busy}>
            {tt('turn.undo')} <Undo2 className="h-3 w-3" strokeWidth={2} aria-hidden />
          </button>
          <button type="button" className="is-primary" onClick={openReviewChanges}>
            {tt('turn.review')}
          </button>
        </span>
      </div>
      {expanded && (
      <div className="vlm-turn-card-files">
        {shown.map((f) => {
          const slash = f.path.lastIndexOf('/');
          const dir = slash >= 0 ? f.path.slice(0, slash + 1) : '';
          const base = slash >= 0 ? f.path.slice(slash + 1) : f.path;
          return (
            <button type="button" key={f.path} className="vlm-turn-card-file" onClick={() => peekFile(f.path)}>
              <span className="vlm-turn-card-path"><span className="vlm-turn-card-dir">{dir}</span>{base}</span>
              <span className="vlm-turn-card-stat">
                <span className="vlm-run-diffstat-add">+{f.added}</span>{' '}
                <span className="vlm-run-diffstat-del">−{f.removed}</span>
              </span>
            </button>
          );
        })}
        {hidden > 0 && (
          <button
            type="button"
            className="vlm-turn-card-more"
            onClick={() => setShowAll(true)}
          >
            {tt(pluralKey('turn.card.more', hidden), { count: hidden })}
          </button>
        )}
      </div>
      )}
    </div>
  );
}
