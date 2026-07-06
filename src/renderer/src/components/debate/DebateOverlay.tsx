import { useState, useEffect, useRef, useCallback } from 'react';
import { X, Play, Copy, Check, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { DebateConfig, DebateResult, DebateRound, DebateParticipant } from '@shared/types';
import type { ProviderId } from '@shared/types';
import { t } from '@/i18n';

// ── Provider/model catalogue for participant selector ─────────────────────────

interface ModelOption {
  providerId: ProviderId;
  modelId: string;
  label: string;
}

const MODEL_OPTIONS: ModelOption[] = [
  { providerId: 'anthropic', modelId: 'claude-opus-4-7',    label: 'Claude Opus 4.7' },
  { providerId: 'anthropic', modelId: 'claude-sonnet-4-6',  label: 'Claude Sonnet 4.6' },
  { providerId: 'anthropic', modelId: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5' },
  { providerId: 'openai',    modelId: 'gpt-4o',             label: 'GPT-4o' },
  { providerId: 'openai',    modelId: 'o4-mini',            label: 'o4-mini' },
  { providerId: 'google',    modelId: 'gemini-2.0-flash',   label: 'Gemini 2.0 Flash' },
  { providerId: 'google',    modelId: 'gemini-2.5-pro',     label: 'Gemini 2.5 Pro' },
  { providerId: 'groq',      modelId: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
  { providerId: 'openrouter', modelId: 'mistralai/mistral-large', label: 'Mistral Large' }
];

function modelKey(p: DebateParticipant): string {
  return `${p.providerId}/${p.modelId}`;
}

// ── Sub-components ─────────────────────────────────────────────────────────────

function ParticipantSelector({
  value,
  onChange,
  label
}: {
  value: DebateParticipant;
  onChange: (p: DebateParticipant) => void;
  label: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] font-mono tracking-[0.12em] uppercase text-text-muted">
        {label}
      </span>
      <select
        className="rounded border border-border-default bg-bg-elevated px-2 py-1.5 text-[12px] text-text-primary outline-none focus:border-border-strong"
        value={modelKey(value)}
        onChange={(e) => {
          const opt = MODEL_OPTIONS.find((o) => `${o.providerId}/${o.modelId}` === e.target.value);
          if (opt) onChange({ providerId: opt.providerId, modelId: opt.modelId });
        }}
      >
        {MODEL_OPTIONS.map((o) => (
          <option key={`${o.providerId}/${o.modelId}`} value={`${o.providerId}/${o.modelId}`}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function RoundBubble({ round, index }: { round: DebateRound; index: number }) {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(() => {
    void navigator.clipboard.writeText(round.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }, [round.text]);

  const modelLabel = round.participantId.split('/').slice(1).join('/');

  return (
    <div className="group relative flex flex-col gap-1.5 rounded-lg border border-border-faint bg-bg-surface p-3">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-mono tracking-[0.1em] uppercase text-text-muted">
          {t('debate.round', { n: round.round })}
        </span>
        <ChevronRight className="h-2.5 w-2.5 text-text-muted" />
        <span className="text-[11px] font-mono text-text-tertiary truncate">{modelLabel}</span>
        <span className="ml-auto flex items-center gap-2 text-[10px] font-mono text-text-muted tabular-nums">
          {typeof round.costUsd === 'number' && <span>${round.costUsd.toFixed(round.costUsd < 0.01 ? 4 : 3)}</span>}
          {typeof round.outputTokens === 'number' && <span>{round.outputTokens} tok</span>}
          <span>{round.ms}ms</span>
        </span>
        <button
          type="button"
          onClick={copy}
          className="ml-1 opacity-0 group-hover:opacity-100 transition-opacity"
          title={t('debate.copy')}
          aria-label={copied ? t('debate.copied') : t('debate.copyResponse')}
        >
          {copied ? (
            <Check className="h-3 w-3 text-success" />
          ) : (
            <Copy className="h-3 w-3 text-text-muted hover:text-text-primary" />
          )}
        </button>
      </div>
      <p className="text-[12px] leading-relaxed text-text-secondary whitespace-pre-wrap break-words">
        {round.text || <span className="text-text-muted italic">…</span>}
      </p>
      <div className="sr-only">{index}</div>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

interface DebateOverlayProps {
  open: boolean;
  onClose: () => void;
}

type OutputTarget = 'clipboard' | 'left' | 'right';

export function DebateOverlay({ open, onClose }: DebateOverlayProps) {
  const [prompt, setPrompt] = useState('');
  const [rounds, setRounds] = useState(2);
  const DEFAULT_PARTICIPANTS: [DebateParticipant, DebateParticipant] = [
    { providerId: 'anthropic', modelId: 'claude-sonnet-4-6' },
    { providerId: 'openai',    modelId: 'gpt-4o' }
  ];
  const [participants, setParticipants] = useState<DebateParticipant[]>(DEFAULT_PARTICIPANTS);
  const [liveRounds, setLiveRounds] = useState<DebateRound[]>([]);
  const [result, setResult] = useState<DebateResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<OutputTarget | null>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  // Focus textarea when opened.
  useEffect(() => {
    if (open) {
      setTimeout(() => promptRef.current?.focus(), 80);
    }
  }, [open]);

  // Clean up live subscription on unmount.
  useEffect(() => {
    return () => { unsubRef.current?.(); };
  }, []);

  const handleRun = useCallback(async () => {
    if (!prompt.trim() || running) return;
    setRunning(true);
    setError(null);
    setLiveRounds([]);
    setResult(null);

    // Subscribe to round broadcasts before firing the invoke so we
    // don't miss the first round if it arrives fast.
    unsubRef.current?.();
    unsubRef.current = window.api.debate.onRound((round) => {
      setLiveRounds((prev) => [...prev, round]);
    });

    const config: DebateConfig = {
      prompt: prompt.trim(),
      participants,
      rounds
    };

    try {
      const res = await window.api.debate.run(config);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
      unsubRef.current?.();
      unsubRef.current = null;
    }
  }, [prompt, participants, rounds, running]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleRun();
    }
    if (e.key === 'Escape') onClose();
  }, [handleRun, onClose]);

  const copyOutput = useCallback((target: OutputTarget, text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(target);
      setTimeout(() => setCopied(null), 1500);
    });
  }, []);

  // Partition rounds by participant column.
  const leftParticipant: DebateParticipant  = participants[0] ?? DEFAULT_PARTICIPANTS[0];
  const rightParticipant: DebateParticipant = participants[1] ?? participants[0] ?? DEFAULT_PARTICIPANTS[1];

  const roundsByParticipant = (p: DebateParticipant) =>
    liveRounds.filter((r) => r.participantId === modelKey(p));

  const leftFinal  = roundsByParticipant(leftParticipant).at(-1)?.text ?? '';
  const rightFinal = roundsByParticipant(rightParticipant).at(-1)?.text ?? '';

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
      style={{ background: 'rgba(0,0,0,0.72)' }}
      onKeyDown={handleKeyDown}
    >
      <div
        className="relative flex w-full max-w-5xl flex-col rounded-xl border border-border-default bg-bg-base shadow-[var(--shadow-pop)]"
        style={{ maxHeight: 'calc(100vh - 3rem)', minHeight: 400 }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Title bar */}
        <div className="flex shrink-0 items-center gap-3 border-b border-border-faint px-4 py-3">
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
            {t('debate.title')}
          </span>
          <span className="text-[11px] text-text-muted">
            {t('debate.shortcuts')}
          </span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-elevated hover:text-text-primary transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Config bar */}
        <div className="flex shrink-0 flex-wrap items-end gap-4 border-b border-border-faint bg-bg-surface px-4 py-3">
          <ParticipantSelector
            label={t('debate.leftParticipant')}
            value={leftParticipant}
            onChange={(p) =>
              setParticipants((prev) => {
                const right: DebateParticipant = prev[1] ?? DEFAULT_PARTICIPANTS[1];
                return [p, right];
              })
            }
          />
          <ParticipantSelector
            label={t('debate.rightParticipant')}
            value={rightParticipant}
            onChange={(p) =>
              setParticipants((prev) => {
                const left: DebateParticipant = prev[0] ?? DEFAULT_PARTICIPANTS[0];
                return [left, p];
              })
            }
          />
          <div className="flex flex-col gap-1">
            <span className="text-[10px] font-mono tracking-[0.12em] uppercase text-text-muted">
              {t('debate.rounds')}
            </span>
            <input
              type="number"
              min={1}
              max={4}
              value={rounds}
              onChange={(e) => setRounds(Math.max(1, Math.min(4, parseInt(e.target.value, 10) || 2)))}
              className="w-16 rounded border border-border-default bg-bg-elevated px-2 py-1.5 text-[12px] text-text-primary outline-none focus:border-border-strong"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={running || !prompt.trim()}
            className={cn(
              'ml-auto flex h-8 items-center gap-2 rounded-md px-3 text-[12px] font-medium transition-colors',
              running || !prompt.trim()
                ? 'cursor-not-allowed bg-bg-elevated text-text-muted'
                : 'bg-text-primary text-bg-base hover:opacity-90'
            )}
          >
            <Play className="h-3 w-3" />
            {running ? t('debate.running') : t('debate.run')}
          </button>
        </div>

        {/* Prompt */}
        <div className="shrink-0 border-b border-border-faint px-4 py-3">
          <textarea
            ref={promptRef}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t('debate.promptPlaceholder')}
            rows={3}
            className="w-full resize-none rounded border border-border-default bg-bg-elevated px-3 py-2 text-[13px] text-text-primary placeholder:text-text-muted outline-none focus:border-border-strong"
          />
        </div>

        {/* Body: two-column live rounds */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left column */}
          <div className="flex min-w-0 flex-1 flex-col border-r border-border-faint">
            <div className="flex shrink-0 items-center gap-2 border-b border-border-faint px-4 py-2">
              <span className="text-[11px] font-mono text-text-tertiary truncate">
                {modelKey(leftParticipant)}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-3 flex flex-col gap-3">
              {roundsByParticipant(leftParticipant).map((r, i) => (
                <RoundBubble key={`${r.participantId}-${r.round}-${i}`} round={r} index={i} />
              ))}
              {running && roundsByParticipant(leftParticipant).length === 0 && (
                <div className="text-[11px] text-text-muted italic px-1">{t('debate.waiting')}</div>
              )}
            </div>
          </div>

          {/* Right column */}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-2 border-b border-border-faint px-4 py-2">
              <span className="text-[11px] font-mono text-text-tertiary truncate">
                {modelKey(rightParticipant)}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-3 flex flex-col gap-3">
              {roundsByParticipant(rightParticipant).map((r, i) => (
                <RoundBubble key={`${r.participantId}-${r.round}-${i}`} round={r} index={i} />
              ))}
              {running && roundsByParticipant(rightParticipant).length === 0 && (
                <div className="text-[11px] text-text-muted italic px-1">{t('debate.waiting')}</div>
              )}
            </div>
          </div>
        </div>

        {/* Consensus banner */}
        {result?.consensus && (
          <div className="shrink-0 border-t border-border-faint bg-bg-surface px-4 py-2">
            <p className="text-[10px] font-mono tracking-[0.1em] uppercase text-success mb-1">
              {t('debate.consensus')}
            </p>
            <p className="text-[12px] text-text-secondary leading-relaxed line-clamp-3">
              {result.consensus}
            </p>
          </div>
        )}

        {/* Error banner */}
        {error && (
          <div className="shrink-0 border-t border-border-faint bg-bg-surface px-4 py-2">
            <p className="text-[12px] text-danger">{error}</p>
          </div>
        )}

        {/* Footer: pick winner */}
        {(leftFinal || rightFinal) && !running && (
          <div className="flex shrink-0 items-center gap-3 border-t border-border-faint bg-bg-surface px-4 py-3">
            <span className="text-[11px] text-text-muted">{t('debate.pickWinner')}</span>
            {leftFinal && (
              <button
                type="button"
                onClick={() => copyOutput('left', leftFinal)}
                className="flex h-7 items-center gap-1.5 rounded border border-border-default bg-bg-elevated px-3 text-[11px] text-text-secondary hover:border-border-strong hover:text-text-primary transition-colors"
              >
                {copied === 'left' ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                {t('debate.left')}
              </button>
            )}
            {rightFinal && (
              <button
                type="button"
                onClick={() => copyOutput('right', rightFinal)}
                className="flex h-7 items-center gap-1.5 rounded border border-border-default bg-bg-elevated px-3 text-[11px] text-text-secondary hover:border-border-strong hover:text-text-primary transition-colors"
              >
                {copied === 'right' ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                {t('debate.right')}
              </button>
            )}
            {leftFinal && rightFinal && (
              <button
                type="button"
                onClick={() => copyOutput('clipboard', `${leftFinal}\n\n---\n\n${rightFinal}`)}
                className="flex h-7 items-center gap-1.5 rounded border border-border-default bg-bg-elevated px-3 text-[11px] text-text-secondary hover:border-border-strong hover:text-text-primary transition-colors"
              >
                {copied === 'clipboard' ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
                {t('debate.mergeBoth')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
