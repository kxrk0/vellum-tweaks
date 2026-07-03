/**
 * ConversationGraph — Phase 22B "Time Machine" overlay.
 *
 * Full-cover overlay opened via Cmd+Shift+G or `view.openConversationGraph`.
 * Shows all chat sessions for the active workspace as a vertical timeline
 * with fork-parent indicators; clicking a node switches to that session.
 *
 * Design: charcoal monokrom — no colours outside semantic accents.
 * Typography: Geist Mono for structural labels, Geist for body content.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X, GitBranch, MessageSquare, Clock, ArrowUpRight } from 'lucide-react';
import { useChatSessions } from '@/stores/chat-sessions';
import { useChat } from '@/stores/chat';
import { useLayout } from '@/stores/layout';
import { openSession } from '@/components/hub/ProjectsSection';
import { cn } from '@/lib/cn';
import type { ChatSession } from '@shared/types';
import { t } from '@/i18n';

interface ConversationGraphProps {
  open: boolean;
  onClose: () => void;
}

export function ConversationGraph({ open, onClose }: ConversationGraphProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sessions = useChatSessions((s) => s.sessions);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);
  const loadTurns = useChat((s) => s.loadTurns);

  // Sort sessions newest-first. Memoize so the keyboard nav effect can
  // depend on a stable identity.
  const sorted = useMemo(
    () => [...sessions].sort((a, b) => b.updated - a.updated),
    [sessions],
  );

  // Keyboard navigation — arrow keys / j / k move the highlight; Enter
  // switches to the highlighted session; Esc closes. Highlight seeds to
  // the active session when the overlay opens so the first ArrowDown jumps
  // to the next row rather than the top.
  const [highlightIdx, setHighlightIdx] = useState(0);
  useEffect(() => {
    if (!open) return;
    const idx = sorted.findIndex((s) => s.id === activeChatId);
    setHighlightIdx(idx >= 0 ? idx : 0);
  }, [open, activeChatId, sorted]);

  const handleSwitchTo = useCallback(
    async (session: ChatSession) => {
      if (session.id === activeChatId) {
        onClose();
        return;
      }
      // Route through openSession so the renderer's turns + tool-call map
      // hydrate from chatSessions.getHistory — without this, the sidebar
      // row lit up for the new session but the timeline stayed pinned to
      // the previous conversation's turns.
      await openSession(session.id, loadTurns, setActiveChatId);
      onClose();
    },
    [activeChatId, loadTurns, setActiveChatId, onClose]
  );

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (sorted.length === 0) return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        setHighlightIdx((i) => (i + 1) % sorted.length);
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        setHighlightIdx((i) => (i - 1 + sorted.length) % sorted.length);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const sess = sorted[highlightIdx];
        if (sess) void handleSwitchTo(sess);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, sorted, highlightIdx, handleSwitchTo]);

  // Scroll the highlighted row into view as the user navigates.
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    if (!list) return;
    const row = list.querySelector<HTMLElement>('[data-graph-active="true"]');
    row?.scrollIntoView({ block: 'nearest' });
  }, [highlightIdx, open]);

  // Close on backdrop click.
  const handleBackdrop = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === overlayRef.current) onClose();
    },
    [onClose]
  );

  if (!open) return null;

  return (
    <div
      ref={overlayRef}
      className="vlm-tt-overlay"
      onClick={handleBackdrop}
      aria-label={t('convgraph.label')}
      role="dialog"
      aria-modal="true"
    >
      <div className="vlm-tt-panel">
        {/* Header */}
        <div className="vlm-tt-header">
          <div className="vlm-tt-header-left">
            <GitBranch className="h-3.5 w-3.5 text-text-tertiary" />
            <span className="vlm-tt-title">{t('convgraph.title')}</span>
          </div>
          <div className="vlm-tt-header-right">
            <span className="vlm-tt-kbd">ESC</span>
            <button
              type="button"
              className="vlm-tt-close-btn"
              onClick={onClose}
              aria-label={t('common.close')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Session count hint */}
        <div className="vlm-tt-meta">
          <span className="vlm-tt-count">
            {t('convgraph.sessionCount', { count: sorted.length })}
          </span>
          <span className="vlm-tt-hint">{t('convgraph.hint')}</span>
        </div>

        {/* Timeline */}
        <div ref={listRef} className="vlm-tt-timeline">
          {sorted.length === 0 ? (
            <div className="vlm-tt-empty">
              <MessageSquare className="h-5 w-5 text-text-muted" />
              <span>{t('convgraph.noSessions')}</span>
            </div>
          ) : (
            sorted.map((session, index) => (
              <SessionNode
                key={session.id}
                session={session}
                isActive={session.id === activeChatId}
                isHighlighted={index === highlightIdx}
                isFirst={index === 0}
                isLast={index === sorted.length - 1}
                onSwitch={handleSwitchTo}
                onHover={() => setHighlightIdx(index)}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function SessionNode({
  session,
  isActive,
  isHighlighted,
  isFirst,
  isLast,
  onSwitch,
  onHover,
}: {
  session: ChatSession;
  isActive: boolean;
  isHighlighted?: boolean;
  isFirst: boolean;
  isLast: boolean;
  onSwitch: (s: ChatSession) => void;
  onHover?: () => void;
}) {
  const relativeTime = formatRelativeTime(session.updated);

  return (
    <div
      data-graph-active={isHighlighted ? 'true' : undefined}
      onMouseEnter={onHover}
      className={cn('vlm-tt-node-wrapper', isLast && 'is-last', isHighlighted && 'is-highlighted')}
      style={isHighlighted ? { background: 'rgba(255,255,255,0.025)' } : undefined}
    >
      {/* Vertical rail */}
      <div className="vlm-tt-rail">
        <div className={cn('vlm-tt-graph-node-dot', isActive && 'is-active', isFirst && 'is-first')} />
        {!isLast && <div className="vlm-tt-rail-line" />}
      </div>

      {/* Content */}
      <button
        type="button"
        className={cn('vlm-tt-graph-node', isActive && 'is-active')}
        onClick={() => onSwitch(session)}
        title={isActive ? t('convgraph.currentSession') : t('convgraph.switchTo', { title: session.title })}
      >
        <div className="vlm-tt-node-header">
          <span className="vlm-tt-node-title">
            {session.title || t('convgraph.untitled')}
          </span>
          {!isActive && <ArrowUpRight className="vlm-tt-node-arrow h-3 w-3" />}
          {isActive && (
            <span className="vlm-tt-active-badge">{t('convgraph.active')}</span>
          )}
        </div>
        <div className="vlm-tt-node-meta">
          <span className="vlm-tt-node-stat">
            <MessageSquare className="h-2.5 w-2.5" />
            {session.messageCount}
          </span>
          <span className="vlm-tt-node-sep" aria-hidden>·</span>
          <span className="vlm-tt-node-stat">
            <Clock className="h-2.5 w-2.5" />
            {relativeTime}
          </span>
          {session.model && (
            <>
              <span className="vlm-tt-node-sep" aria-hidden>·</span>
              <span className="vlm-tt-node-model">{session.model}</span>
            </>
          )}
        </div>
      </button>
    </div>
  );
}

function formatRelativeTime(epochMs: number): string {
  const delta = Date.now() - epochMs;
  const s = Math.floor(delta / 1000);
  if (s < 60) return t('time.justNow');
  const m = Math.floor(s / 60);
  if (m < 60) return t('time.minutesAgo', { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('time.hoursAgo', { count: h });
  const d = Math.floor(h / 24);
  if (d < 30) return t('time.daysAgo', { count: d });
  const mo = Math.floor(d / 30);
  return t('time.monthsAgo', { count: mo });
}

/** Hook: read layout store flag for the overlay. */
export function useConversationGraph() {
  const conversationGraphOpen = useLayout((s) => s.conversationGraphOpen);
  const setConversationGraphOpen = useLayout((s) => s.setConversationGraphOpen);
  return { conversationGraphOpen, setConversationGraphOpen };
}
