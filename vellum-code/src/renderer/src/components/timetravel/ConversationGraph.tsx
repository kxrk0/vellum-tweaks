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

import { useCallback, useEffect, useRef } from 'react';
import { X, GitBranch, MessageSquare, Clock, ArrowUpRight } from 'lucide-react';
import { useChatSessions } from '@/stores/chat-sessions';
import { useLayout } from '@/stores/layout';
import { cn } from '@/lib/cn';
import type { ChatSession } from '@shared/types';

interface ConversationGraphProps {
  open: boolean;
  onClose: () => void;
}

export function ConversationGraph({ open, onClose }: ConversationGraphProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const sessions = useChatSessions((s) => s.sessions);
  const activeChatId = useChatSessions((s) => s.activeChatId);
  const setActiveChatId = useChatSessions((s) => s.setActiveChatId);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Close on backdrop click.
  const handleBackdrop = useCallback(
    (e: React.MouseEvent) => {
      if (e.target === overlayRef.current) onClose();
    },
    [onClose]
  );

  const handleSwitchTo = useCallback(
    async (session: ChatSession) => {
      if (session.id === activeChatId) {
        onClose();
        return;
      }
      await window.api.chatSessions?.switch(session.id);
      setActiveChatId(session.id);
      onClose();
    },
    [activeChatId, setActiveChatId, onClose]
  );

  if (!open) return null;

  // Sort sessions newest-first.
  const sorted = [...sessions].sort((a, b) => b.updated - a.updated);

  return (
    <div
      ref={overlayRef}
      className="vlm-tt-overlay"
      onClick={handleBackdrop}
      aria-label="Time Machine — Conversation Graph"
      role="dialog"
      aria-modal="true"
    >
      <div className="vlm-tt-panel">
        {/* Header */}
        <div className="vlm-tt-header">
          <div className="vlm-tt-header-left">
            <GitBranch className="h-3.5 w-3.5 text-text-tertiary" />
            <span className="vlm-tt-title">TIME MACHINE</span>
          </div>
          <div className="vlm-tt-header-right">
            <span className="vlm-tt-kbd">ESC</span>
            <button
              type="button"
              className="vlm-tt-close-btn"
              onClick={onClose}
              aria-label="Close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Session count hint */}
        <div className="vlm-tt-meta">
          <span className="vlm-tt-count">
            {sorted.length} session{sorted.length !== 1 ? 's' : ''}
          </span>
          <span className="vlm-tt-hint">Click to switch · Cmd+Shift+G to toggle</span>
        </div>

        {/* Timeline */}
        <div className="vlm-tt-timeline">
          {sorted.length === 0 ? (
            <div className="vlm-tt-empty">
              <MessageSquare className="h-5 w-5 text-text-muted" />
              <span>No sessions yet</span>
            </div>
          ) : (
            sorted.map((session, index) => (
              <SessionNode
                key={session.id}
                session={session}
                isActive={session.id === activeChatId}
                isFirst={index === 0}
                isLast={index === sorted.length - 1}
                onSwitch={handleSwitchTo}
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
  isFirst,
  isLast,
  onSwitch
}: {
  session: ChatSession;
  isActive: boolean;
  isFirst: boolean;
  isLast: boolean;
  onSwitch: (s: ChatSession) => void;
}) {
  const relativeTime = formatRelativeTime(session.updated);

  return (
    <div className={cn('vlm-tt-node-wrapper', isLast && 'is-last')}>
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
        title={isActive ? 'Current session' : `Switch to: ${session.title}`}
      >
        <div className="vlm-tt-node-header">
          <span className="vlm-tt-node-title">
            {session.title || 'Untitled session'}
          </span>
          {!isActive && <ArrowUpRight className="vlm-tt-node-arrow h-3 w-3" />}
          {isActive && (
            <span className="vlm-tt-active-badge">ACTIVE</span>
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
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  const mo = Math.floor(d / 30);
  return `${mo}mo ago`;
}

/** Hook: read layout store flag for the overlay. */
export function useConversationGraph() {
  const conversationGraphOpen = useLayout((s) => s.conversationGraphOpen);
  const setConversationGraphOpen = useLayout((s) => s.setConversationGraphOpen);
  return { conversationGraphOpen, setConversationGraphOpen };
}
