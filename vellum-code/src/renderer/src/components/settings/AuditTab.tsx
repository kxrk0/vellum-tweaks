import { useState } from 'react';
import { Download, Eye } from 'lucide-react';
import { useChatSessions } from '@/stores/chat-sessions';

function relativeTime(ms: number): string {
  const delta = Date.now() - ms;
  const s = Math.floor(delta / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d < 30 ? `${d}d ago` : `${Math.floor(d / 30)}mo ago`;
}

export function AuditTab() {
  const sessions = useChatSessions((s) => s.sessions);
  const [preview, setPreview] = useState<{ sessionId: string; md: string } | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  const handlePreview = async (sessionId: string): Promise<void> => {
    setLoading(sessionId);
    try {
      const md = await window.api.audit.exportSession(sessionId);
      setPreview({ sessionId, md });
    } finally {
      setLoading(null);
    }
  };

  const handleSaveAs = async (sessionId: string): Promise<void> => {
    setLoading(sessionId);
    try {
      await window.api.audit.saveAs(sessionId);
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[640px] px-5 py-5">
        {/* Heading */}
        <div className="mb-6">
          <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">Audit Trail</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Export a structured audit of any chat session — file changes, tool calls, reasoning
            and alternatives considered. Useful for code-review, compliance, and postmortems.
          </p>
        </div>

        {/* Preview pane */}
        {preview && (
          <div className="mb-5 rounded border border-border-faint bg-bg-elevated">
            <div className="flex items-center justify-between border-b border-border-faint px-3 py-2">
              <span className="font-mono text-[11px] text-text-tertiary">Preview</span>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="text-[11px] text-text-muted hover:text-text-secondary"
              >
                Close
              </button>
            </div>
            <pre className="vlm-audit-preview max-h-72 overflow-y-auto whitespace-pre-wrap break-words px-3 py-3 font-mono text-[11px] leading-relaxed text-text-secondary">
              {preview.md}
            </pre>
          </div>
        )}

        {/* Session list */}
        {sessions.length === 0 ? (
          <p className="text-[12px] text-text-muted">No sessions found for the current workspace.</p>
        ) : (
          <div className="vlm-settings-card flex flex-col">
            {sessions.map((s) => (
              <div key={s.id} className="vlm-settings-row">
                <div className="min-w-0 flex-1">
                  <p className="vlm-settings-row-label truncate">{s.title}</p>
                  <p className="vlm-settings-row-desc">{relativeTime(s.updated)} · {s.messageCount} messages</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    title="Preview audit"
                    disabled={loading === s.id}
                    onClick={() => { void handlePreview(s.id); }}
                    className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-overlay hover:text-text-primary disabled:opacity-40"
                  >
                    <Eye className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="Save audit as markdown"
                    disabled={loading === s.id}
                    onClick={() => { void handleSaveAs(s.id); }}
                    className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-overlay hover:text-text-primary disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
