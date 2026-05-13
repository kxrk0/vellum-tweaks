import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement
} from 'react';
import type * as Monaco from 'monaco-editor';
import { Loader2, Check, X, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/cn';
import { detectLanguage } from './EditorPane';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface InlineEditState {
  editor: Monaco.editor.IStandaloneCodeEditor;
  monaco: typeof Monaco;
  selection: Monaco.Selection;
}

interface Props {
  state: InlineEditState;
  onDismiss: () => void;
}

// ── Positioning ───────────────────────────────────────────────────────────────

interface OverlayPosition {
  top: number;
  left: number;
}

function computePosition(
  editor: Monaco.editor.IStandaloneCodeEditor,
  selection: Monaco.Selection
): OverlayPosition | null {
  const line = selection.startLineNumber;
  const scrolledPos = editor.getScrolledVisiblePosition({ lineNumber: line, column: 1 });
  if (!scrolledPos) return null;

  const domNode = editor.getDomNode();
  if (!domNode) return null;

  const rect = domNode.getBoundingClientRect();
  const OVERLAY_HEIGHT = 40; // h-10
  const GAP = 6;

  return {
    top: rect.top + scrolledPos.top - OVERLAY_HEIGHT - GAP,
    left: rect.left + 48 // past gutter
  };
}

// ── Tentative edit helpers ────────────────────────────────────────────────────

interface TentativeEdit {
  original: string;
  monacoRange: Monaco.Range;
}

// ── Component ─────────────────────────────────────────────────────────────────

type Phase = 'input' | 'loading' | 'review';

export function InlineEditOverlay({ state, onDismiss }: Props): ReactElement {
  const { editor, monaco: monacoLib, selection } = state;

  const [prompt, setPrompt] = useState('');
  const [phase, setPhase] = useState<Phase>('input');
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState<OverlayPosition | null>(null);
  const [tentative, setTentative] = useState<TentativeEdit | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  // Position the overlay
  useEffect(() => {
    function recompute(): void {
      setPos(computePosition(editor, selection));
    }
    recompute();
    const disposable = editor.onDidScrollChange(recompute);
    return () => disposable.dispose();
  }, [editor, selection]);

  // Autofocus on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Dismiss on click outside
  useEffect(() => {
    function onPointerDown(e: PointerEvent): void {
      if (overlayRef.current && !overlayRef.current.contains(e.target as Node)) {
        handleDismiss();
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tentative]);

  const handleDismiss = useCallback((): void => {
    abortRef.current?.abort();
    onDismiss();
  }, [onDismiss]);

  const handleReject = useCallback((): void => {
    if (tentative) {
      editor.executeEdits('inline-ai-revert', [{
        range: tentative.monacoRange,
        text: tentative.original
      }]);
      setTentative(null);
    }
    onDismiss();
  }, [editor, tentative, onDismiss]);

  const handleAccept = useCallback((): void => {
    // Just dismiss — the tentative edit is already in the buffer.
    setTentative(null);
    onDismiss();
  }, [onDismiss]);

  const runEdit = useCallback(async (instructionPrompt: string): Promise<void> => {
    if (!instructionPrompt.trim()) return;

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    // Revert any existing tentative edit before re-running
    if (tentative) {
      editor.executeEdits('inline-ai-revert', [{
        range: tentative.monacoRange,
        text: tentative.original
      }]);
      setTentative(null);
    }

    setPhase('loading');
    setError(null);

    const model = editor.getModel();
    if (!model) { setPhase('input'); return; }

    const fullContent = model.getValue();
    const selectedText = model.getValueInRange(selection);
    const filePath = model.uri.fsPath;
    const language = detectLanguage(filePath.split(/[/\\]/).pop() ?? '');

    // Capture current range before the edit changes line counts.
    const rangeSnapshot = {
      startLineNumber: selection.startLineNumber,
      startColumn: selection.startColumn,
      endLineNumber: selection.endLineNumber,
      endColumn: selection.endColumn
    };

    let result: import('@shared/types').InlineEditResponse;
    try {
      result = await window.api.inlineAI.edit({
        filePath,
        language,
        fullContent,
        selection: {
          startLine: selection.startLineNumber,
          endLine: selection.endLineNumber,
          startCol: selection.startColumn,
          endCol: selection.endColumn
        },
        selectedText,
        prompt: instructionPrompt
      });
    } catch (err) {
      if (ac.signal.aborted) return;
      setError((err as { message?: string }).message ?? 'Edit failed');
      setPhase('input');
      return;
    }

    if (ac.signal.aborted) return;

    // Apply tentative replacement using the monacoLib passed from EditorPane.
    const editRange = new monacoLib.Range(
      rangeSnapshot.startLineNumber,
      rangeSnapshot.startColumn,
      rangeSnapshot.endLineNumber,
      rangeSnapshot.endColumn
    );

    editor.executeEdits('inline-ai-tentative', [{
      range: editRange,
      text: result.replacement
    }]);

    setTentative({
      original: selectedText,
      monacoRange: editRange
    });
    setPhase('review');
  }, [editor, selection, tentative]);

  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter' && phase === 'input') {
      e.preventDefault();
      void runEdit(prompt);
    }
    if (e.key === 'Enter' && phase === 'review') {
      e.preventDefault();
      handleAccept();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (phase === 'review') handleReject();
      else handleDismiss();
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'r' && phase === 'review') {
      e.preventDefault();
      setPhase('input');
      void runEdit(prompt);
    }
  }, [phase, prompt, runEdit, handleAccept, handleReject, handleDismiss]);

  if (!pos) return <></>;

  return (
    <div
      ref={overlayRef}
      className="vlm-inline-edit-overlay"
      style={{ top: pos.top, left: pos.left }}
      onKeyDown={handleKeyDown}
    >
      {/* Input row */}
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        {/* AI label */}
        <span className="vlm-mono-caps shrink-0 text-[10px] text-text-muted">AI</span>

        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Edit instruction…"
          disabled={phase === 'loading'}
          className="vlm-inline-edit-input flex-1"
          spellCheck={false}
          autoComplete="off"
        />

        {phase === 'loading' && (
          <Loader2 className="vlm-inline-edit-spinner h-3.5 w-3.5 shrink-0 animate-spin text-text-muted" />
        )}

        {phase === 'input' && (
          <>
            <button
              type="button"
              title="Submit (Enter)"
              disabled={!prompt.trim()}
              onClick={() => void runEdit(prompt)}
              className="vlm-inline-edit-action-btn"
            >
              <Check className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="Cancel (Esc)"
              onClick={handleDismiss}
              className="vlm-inline-edit-action-btn vlm-inline-edit-action-cancel"
            >
              <X className="h-3 w-3" />
            </button>
          </>
        )}

        {phase === 'review' && (
          <>
            <button
              type="button"
              title="Accept (Enter)"
              onClick={handleAccept}
              className="vlm-inline-edit-action-btn vlm-inline-edit-action-accept"
            >
              <Check className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="Reject (Esc)"
              onClick={handleReject}
              className="vlm-inline-edit-action-btn vlm-inline-edit-action-cancel"
            >
              <X className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="Regenerate (Cmd+R)"
              onClick={() => { setPhase('input'); void runEdit(prompt); }}
              className="vlm-inline-edit-action-btn"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </>
        )}
      </div>

      {/* Error strip */}
      {error && (
        <div className="border-t border-border-faint px-2 py-1 text-[11px] text-rose-400">
          {error}
        </div>
      )}

      {/* Review hint strip */}
      {phase === 'review' && !error && (
        <div className="border-t border-border-faint px-2 py-1 text-[10px] text-text-muted">
          <span className="opacity-60">Accept</span>
          <kbd className="mx-1 rounded bg-bg-overlay px-1 font-mono text-[9px]">↵</kbd>
          <span className="opacity-60">Reject</span>
          <kbd className="mx-1 rounded bg-bg-overlay px-1 font-mono text-[9px]">Esc</kbd>
          <span className="opacity-60">Regen</span>
          <kbd className="mx-1 rounded bg-bg-overlay px-1 font-mono text-[9px]">⌘R</kbd>
        </div>
      )}
    </div>
  );
}
