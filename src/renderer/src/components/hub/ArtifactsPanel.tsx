import { useEffect, useMemo, useState, type ReactElement } from 'react';
import ReactMarkdown from 'react-markdown';
import { FileText, ListChecks, Globe, Loader2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useChat } from '@/stores/chat';
import { useLayout } from '@/stores/layout';
import { usePreview } from '@/stores/preview';
import { useT } from '@/i18n';
import { artifactsFrom, type Artifact } from '@/lib/artifacts';
import { toFileUrl, basename } from '@/lib/preview-url';
import { PlanChecklist } from '@/components/chat/PlanChecklist';
import { REMARK_PLUGINS, ANSWER_MARKDOWN } from '@/components/message/markdown-config';

/**
 * What this conversation produced, as tabs.
 *
 * The agent's own documents used to have nowhere to be. A written `.html`
 * reached the Preview tab, a plan reached the dock above the composer, and a
 * written `.md` — a spec, an implementation plan, a report — scrolled away in
 * the transcript with every other tool row, so the thing the turn was ABOUT
 * was the one thing you could not go back to.
 *
 * Nothing here re-implements a renderer. A document goes through the same
 * markdown pass as the assistant's prose, so its callouts, its mermaid
 * diagrams and its code all look the way they look in the answer. A page
 * hands off to the Browser tab rather than opening a second webview onto the
 * same file.
 */

const ICON: Record<Artifact['kind'], typeof FileText> = {
  document: FileText,
  plan: ListChecks,
  page: Globe,
};

/** The steps of the last plan the agent committed to, or null. */
function useLatestPlan(): Record<string, unknown> | null {
  const calls = useChat((s) => s.toolCalls);
  return useMemo(() => {
    let latest: Record<string, unknown> | null = null;
    for (const c of Object.values(calls)) {
      if (c.name !== 'update_plan' || c.status !== 'success' || c.isError) continue;
      const steps = c.finalInput?.['steps'];
      if (Array.isArray(steps) && steps.length > 0) latest = c.finalInput ?? null;
    }
    return latest;
  }, [calls]);
}

/**
 * `rev` is the artifact's write count, and it is what makes the tab live.
 *
 * The effect keyed on `path` alone, so an agent that rewrote the open document
 * left the panel showing the version it had when the tab was opened — which is
 * the exact failure the transcript already had, one surface further on. The
 * count comes from the derivation, so there is no second watcher and no poll:
 * a successful write lands in `toolCalls`, the count moves, the file is read
 * again.
 */
function DocumentBody({ path, rev }: { path: string; rev: number }): ReactElement {
  const tt = useT();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setText(null);
    setError('');
    void window.api.editor
      .openFile(path)
      .then((f) => {
        if (live) setText(f.content);
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      live = false;
    };
  }, [path, rev]);

  if (error) {
    return (
      <div className="vlm-artifact-empty">
        {tt('artifacts.unreadable')}
        <p className="mt-1 font-mono text-[11px] text-text-muted">{error}</p>
      </div>
    );
  }
  if (text === null) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-4 w-4 animate-spin text-text-muted" aria-hidden />
      </div>
    );
  }
  return (
    <div className="vlm-artifact-doc">
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

export function ArtifactsPanel(): ReactElement {
  const tt = useT();
  const calls = useChat((s) => s.toolCalls);
  const root = useChat((s) => s.workspaceRoot);
  const plan = useLatestPlan();
  const setRailTab = useLayout((s) => s.setRailTab);
  const artifacts = useMemo(() => artifactsFrom(calls), [calls]);
  const [activeId, setActiveId] = useState<string | null>(null);

  // The strip never reorders, so the first one is a stable default — but a
  // tab that has gone (a new conversation) must not stay selected.
  const active =
    artifacts.find((a) => a.id === activeId) ?? artifacts[0] ?? null;

  useEffect(() => {
    if (active && active.id !== activeId) setActiveId(active.id);
  }, [active, activeId]);

  if (artifacts.length === 0) {
    return <div className="vlm-artifact-empty">{tt('artifacts.empty')}</div>;
  }

  const openPage = (path: string): void => {
    usePreview.getState().addFileSource(toFileUrl(path, root), basename(path));
    setRailTab('preview');
  };

  return (
    <div className="vlm-artifacts">
      {/* A roving tabindex: Tab reaches the strip, the arrows move within it.
          The design database had nothing for this visual pattern and one
          thing for the behaviour — keyboard reach with visible focus, its
          own highest severity — so that is what it contributes here. */}
      <div className="vlm-artifact-strip" role="tablist" aria-label={tt('rail.artifacts')}>
        {artifacts.map((a, i) => {
          const Icon = ICON[a.kind];
          const selected = active?.id === a.id;
          return (
            <button
              key={a.id}
              type="button"
              role="tab"
              id={`vlm-artifact-tab-${i}`}
              aria-selected={selected}
              aria-controls="vlm-artifact-body"
              tabIndex={selected ? 0 : -1}
              className={cn('vlm-artifact-tab', selected && 'is-active')}
              onClick={() => setActiveId(a.id)}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                if (step === 0) return;
                e.preventDefault();
                const next = artifacts[(i + step + artifacts.length) % artifacts.length];
                if (!next) return;
                setActiveId(next.id);
                document
                  .getElementById(
                    `vlm-artifact-tab-${(i + step + artifacts.length) % artifacts.length}`
                  )
                  ?.focus();
              }}
            >
              <Icon className="h-3 w-3" aria-hidden />
              <span className="truncate">{a.title}</span>
            </button>
          );
        })}
      </div>

      <div className="vlm-artifact-body" id="vlm-artifact-body" role="tabpanel">
        {active?.kind === 'plan' && <PlanChecklist input={plan} />}
        {active?.kind === 'document' && active.path && (
          <DocumentBody path={active.path} rev={active.writes} />
        )}
        {active?.kind === 'page' && active.path && (
          <div className="vlm-artifact-empty">
            {tt('artifacts.pageLivesInBrowser')}
            <button
              type="button"
              className="vlm-artifact-open"
              onClick={() => openPage(active.path!)}
            >
              <Globe className="h-3 w-3" aria-hidden />
              {tt('artifacts.openInBrowser', { name: active.title })}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
