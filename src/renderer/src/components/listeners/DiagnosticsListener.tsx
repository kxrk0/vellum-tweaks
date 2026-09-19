import { useEffect } from 'react';
import { monacoIfLoaded } from '../hub/RailEditorPane';
import type { Diagnostic } from '@shared/types';

/**
 * Answers main's diagnostics requests — the last hop of `@problems`.
 *
 * Main has broadcast `IPC.Diagnostics.Request` since the mention shipped, and
 * nothing in the renderer ever listened. Every `@problems` therefore sat out
 * the bridge's 3-second timeout and resolved empty, which the prompt rendered
 * as "no diagnostics reported": a workspace with a failing typecheck, reported
 * to the model as clean, at a cost of three seconds a message.
 *
 * What it can honestly answer is the editor's own markers — the files open in
 * the rail. That is a scope, not the workspace, so the count of inspected
 * files rides along and main says which of the three cases it got. Monaco is
 * never loaded to answer: a session that has opened no file replies
 * immediately with an inspection of nothing, and main tells the model to run
 * the project's typecheck instead of pretending.
 */
export function DiagnosticsListener() {
  useEffect(() => {
    const off = window.api.diagnostics.onRequest((req) => {
      const monaco = monacoIfLoaded();
      if (!monaco) {
        void window.api.diagnostics.respond({ id: req.id, markers: [], inspectedFiles: 0 });
        return;
      }

      const models = monaco.editor.getModels().filter((m) => !m.isDisposed());
      const inspected = new Set<string>();
      const markers: Diagnostic[] = [];

      for (const model of models) {
        // Monaco's URI for these models is the file path the rail opened.
        const path = model.uri.path.replace(/^\//, '');
        if (req.pathFilter && !path.includes(req.pathFilter)) continue;
        inspected.add(path);
        for (const m of monaco.editor.getModelMarkers({ resource: model.uri })) {
          markers.push({
            path,
            line: m.startLineNumber,
            col: m.startColumn,
            // Monaco severities: 8 = Error, 4 = Warning, 2 = Info, 1 = Hint.
            severity:
              m.severity === 8 ? 'error' : m.severity === 4 ? 'warning' : m.severity === 1 ? 'hint' : 'info',
            message: m.message,
            ...(m.code ? { code: String(typeof m.code === 'object' ? m.code.value : m.code) } : {}),
          });
        }
      }

      void window.api.diagnostics.respond({
        id: req.id,
        markers,
        inspectedFiles: inspected.size,
      });
    });
    return off;
  }, []);

  return null;
}
