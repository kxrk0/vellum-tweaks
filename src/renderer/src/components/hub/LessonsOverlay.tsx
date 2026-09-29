import { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useT } from '@/i18n';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import type { PendingLessons } from '@shared/types';

/**
 * Lessons a landed task proposed for the project brain. Each one is a
 * sentence with the line it was drawn from; the user keeps some, all or
 * none, and only what is kept is written into `.vellum/brain/`. Opened by
 * `vlm:open-lessons` with `{ taskId }` from "Needs you".
 */
export function LessonsOverlay() {
  const tt = useT();
  const [entry, setEntry] = useState<PendingLessons | null>(null);
  const [keep, setKeep] = useState<boolean[]>([]);
  const [busy, setBusy] = useState(false);

  const close = useCallback(() => setEntry(null), []);

  useEffect(() => {
    const onOpen = (e: Event): void => {
      const { taskId } = (e as CustomEvent<{ taskId: string }>).detail;
      window.api.brain
        .pendingLessons()
        .then((list) => {
          const found = list.find((p) => p.taskId === taskId) ?? null;
          setEntry(found);
          setKeep(found ? found.lessons.map(() => true) : []);
        })
        .catch((err: unknown) => toast.error(unwrapIpcError(err)));
    };
    window.addEventListener('vlm:open-lessons', onOpen);
    return () => window.removeEventListener('vlm:open-lessons', onOpen);
  }, []);

  useEffect(() => {
    if (!entry) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [entry, close]);

  if (!entry) return null;

  const decide = async (indices: number[]): Promise<void> => {
    setBusy(true);
    try {
      const added = await window.api.brain.acceptLessons(entry.taskId, indices);
      if (indices.length > 0) toast.success(tt('lessons.kept', { count: added }));
      close();
    } catch (err) {
      toast.error(unwrapIpcError(err));
    } finally {
      setBusy(false);
    }
  };
  const chosen = keep.flatMap((k, i) => (k ? [i] : []));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="vlm-lessons-title" className="vlm-lessons-panel">
        <div className="vlm-attempts-head">
          <div className="min-w-0 flex-1">
            <h2 id="vlm-lessons-title" className="vlm-attempts-brief">
              {tt('lessons.title')}
            </h2>
            <p className="vlm-attempts-sub" title={entry.title}>
              {tt('lessons.from', { title: entry.title })}
            </p>
          </div>
          <button type="button" onClick={close} className="vlm-mcp-icon-btn" aria-label={tt('hub.taskDiffClose')}>
            <X size={14} aria-hidden />
          </button>
        </div>
        <ul className="vlm-lessons-list">
          {entry.lessons.map((l, i) => (
            <li key={i} className="vlm-lessons-item">
              <label className="vlm-lessons-label">
                <input
                  type="checkbox"
                  checked={keep[i] ?? false}
                  onChange={(e) => setKeep((k) => k.map((v, j) => (j === i ? e.target.checked : v)))}
                />
                <span className="min-w-0 flex-1">
                  <span className="vlm-lessons-section">{tt(l.section === 'pitfalls' ? 'lessons.pitfall' : 'lessons.decision')}</span>
                  <span className="vlm-lessons-text">{l.claim.text}</span>
                  {l.claim.anchor && (
                    <code className="vlm-lessons-anchor">
                      {l.claim.anchor.path}:{l.claim.anchor.line}
                    </code>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="vlm-taskplan-foot">
          <p className="vlm-attempts-foot">{tt('lessons.note')}</p>
          <button type="button" className="vlm-attempts-btn" disabled={busy} onClick={() => void decide([])}>
            {tt('lessons.dismiss')}
          </button>
          <button type="button" className="vlm-attempts-btn is-primary" disabled={busy || chosen.length === 0} onClick={() => void decide(chosen)}>
            {tt('lessons.keep')}
          </button>
        </div>
      </div>
    </div>
  );
}
