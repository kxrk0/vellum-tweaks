import { useState } from 'react';
import { FileCheck2, Undo2 } from 'lucide-react';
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
 * The closing card of a turn that changed files — Codex's "Edited 2 files":
 * the count and the diff stat, Undo and Review, then one row a file. It
 * replaces the `◇ 3 files changed · 22s` line (user call 2026-09-05). Undo is
 * the same walk `/undo` takes; Review opens the changes overlay.
 */
export function TurnFilesCard({ files, edited }: { files: ChangedFile[]; edited: boolean }) {
  const tt = useT();
  const [busy, setBusy] = useState(false);
  const added = files.reduce((n, f) => n + f.added, 0);
  const removed = files.reduce((n, f) => n + f.removed, 0);
  const title = tt(pluralKey(edited ? 'turn.card.edited' : 'turn.card.created', files.length), { count: files.length });

  const undo = async (): Promise<void> => {
    const chatId = useChatSessions.getState().activeChatId;
    if (!chatId || busy) return;
    setBusy(true);
    try {
      const r = await undoOnce(chatId);
      if (r.ok) toast.success(tt('turn.undone', { count: r.restored }));
      else toast.info(tt('turn.nothingToUndo'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="vlm-turn-card">
      <div className="vlm-turn-card-head">
        <span className="vlm-turn-card-ic" aria-hidden>
          <FileCheck2 className="h-3.5 w-3.5" strokeWidth={1.8} />
        </span>
        <span className="vlm-turn-card-title">
          <span>{title}</span>
          <span className="vlm-turn-card-sum">
            <span className="vlm-run-diffstat-add">+{added}</span>{' '}
            <span className="vlm-run-diffstat-del">−{removed}</span>
          </span>
        </span>
        <span className="vlm-turn-card-acts">
          <button type="button" onClick={() => void undo()} disabled={busy}>
            {tt('turn.undo')} <Undo2 className="h-3 w-3" strokeWidth={2} aria-hidden />
          </button>
          <button type="button" className="is-primary" onClick={openReviewChanges}>
            {tt('turn.review')}
          </button>
        </span>
      </div>
      <div className="vlm-turn-card-files">
        {files.map((f) => {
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
      </div>
    </div>
  );
}
