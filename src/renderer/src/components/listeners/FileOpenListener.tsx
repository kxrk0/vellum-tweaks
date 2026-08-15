import { useEffect, useRef } from 'react';
import { FILE_PEEK_EVENT, toWorkspaceRelative, type FilePeekRequest } from '@/lib/file-peek';
import { useEditorTabs } from '@/stores/editor-tabs';
import { useChat } from '@/stores/chat';
import { toast } from '@/lib/toast';
import { t } from '@/i18n';

/**
 * Routes every "open this file" request into the rail editor.
 *
 * Headless — it replaces the modal that used to cover the conversation with a
 * tab beside it. A path that cannot be opened reports once per path: the old
 * overlay raised a toast on every attempt, so a row that could never resolve
 * (a directory, say) stacked a column of identical errors.
 */
export function FileOpenListener() {
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const reported = useRef(new Set<string>());

  useEffect(() => {
    function onOpen(e: Event): void {
      const detail = (e as CustomEvent<FilePeekRequest>).detail;
      if (!detail?.path) return;
      const rel = toWorkspaceRelative(detail.path, workspaceRoot);
      if (!rel) {
        if (!reported.current.has(detail.path)) {
          reported.current.add(detail.path);
          toast.error(t('peek.openFailed', { path: detail.path }));
        }
        return;
      }
      void useEditorTabs
        .getState()
        .open(rel, detail.line)
        .catch(() => {
          if (reported.current.has(rel)) return;
          reported.current.add(rel);
          toast.error(t('peek.openFailed', { path: rel }));
        });
    }
    window.addEventListener(FILE_PEEK_EVENT, onOpen);
    return () => window.removeEventListener(FILE_PEEK_EVENT, onOpen);
  }, [workspaceRoot]);

  // A new workspace makes old failures irrelevant.
  useEffect(() => {
    reported.current.clear();
    useEditorTabs.getState().closeAll();
  }, [workspaceRoot]);

  return null;
}
