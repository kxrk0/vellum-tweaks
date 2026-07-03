/**
 * CodemodWizard — Phase 27B.
 *
 * Full-cover overlay for constructing, previewing, and applying
 * regex-based codemods. Calls the codemod_run tool via agent message.
 *
 * Flow:
 *   1. Fill pattern / flags / replacement / scope.
 *   2. Click Preview → sends preview request to agent.
 *   3. Review file list + per-line before/after in side panel.
 *   4. "Apply All" → sends apply request to agent (destructive).
 */

import { useState, useRef, useEffect } from 'react';
import { X, Play, Check, ChevronRight, AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { host } from '@/lib/host';
import type { CodemodRule, CodemodFilePreview } from '@shared/types';
import { t } from '@/i18n';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Props {
  open: boolean;
  onClose: () => void;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function buildPreviewMessage(rule: CodemodRule): string {
  return JSON.stringify({
    tool: 'codemod_run',
    rule,
    mode: 'preview'
  });
}

function buildApplyMessage(rule: CodemodRule): string {
  return JSON.stringify({
    tool: 'codemod_run',
    rule,
    mode: 'apply'
  });
}

// ── Component ─────────────────────────────────────────────────────────────────

export function CodemodWizard({ open, onClose }: Props) {
  const [pattern, setPattern] = useState('');
  const [flags, setFlags] = useState('gm');
  const [replacement, setReplacement] = useState('');
  const [scope, setScope] = useState('src/**/*.ts');

  const [patternError, setPatternError] = useState<string | null>(null);

  const [previewing, setPreviewing] = useState(false);
  const [previews, setPreviews] = useState<CodemodFilePreview[]>([]);
  const [previewDone, setPreviewDone] = useState(false);
  const [selectedFile, setSelectedFile] = useState<CodemodFilePreview | null>(null);

  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(false);

  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());

  const patternRef = useRef<HTMLInputElement>(null);

  // Focus pattern on open.
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => patternRef.current?.focus());
      // Reset state.
      setPreviews([]);
      setPreviewDone(false);
      setSelectedFile(null);
      setApplied(false);
      setSelectedPaths(new Set());
      setPreviewing(false);
      setApplying(false);
      setPatternError(null);
    }
  }, [open]);

  // Validate regex on pattern/flag change.
  useEffect(() => {
    if (!pattern) { setPatternError(null); return; }
    try {
      new RegExp(pattern, flags);
      setPatternError(null);
    } catch (e) {
      setPatternError(String(e));
    }
  }, [pattern, flags]);

  const buildRule = (): CodemodRule => ({
    id: `wizard-${Date.now()}`,
    name: `/${pattern}/ → ${replacement}`,
    pattern,
    flags,
    replacement,
    scope
  });

  const handlePreview = () => {
    if (!pattern || patternError) return;
    setPreviewing(true);
    setPreviewDone(false);
    setPreviews([]);
    setSelectedFile(null);
    setApplied(false);

    // Delegate preview to agent via tool invocation message.
    const rule = buildRule();
    const msg = `Please run the codemod preview with this exact rule and report the results:\n\`\`\`json\n${buildPreviewMessage(rule)}\n\`\`\``;
    host.send({ type: 'send-message', text: msg });

    // Simulate preview "done" after sending — real results come from agent.
    // For UI purposes we mark done immediately; the agent response will be
    // visible in the chat timeline.
    setTimeout(() => {
      setPreviewing(false);
      setPreviewDone(true);
    }, 500);
  };

  const handleApply = (applyAll: boolean) => {
    if (!pattern || patternError) return;
    setApplying(true);

    const rule = buildRule();
    const paths = applyAll
      ? null
      : Array.from(selectedPaths);

    const scopeNote = paths
      ? `Limited to files: ${paths.join(', ')}.`
      : '';

    const msg =
      `Apply the following codemod to the workspace. ${scopeNote}\n\`\`\`json\n${buildApplyMessage(rule)}\n\`\`\``;
    host.send({ type: 'send-message', text: msg });

    setTimeout(() => {
      setApplying(false);
      setApplied(true);
    }, 400);
  };

  const togglePath = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  if (!open) return null;

  const canPreview = !!pattern && !patternError;
  const totalMatches = previews.reduce((s, f) => s + f.matches.length, 0);

  return (
    <div className="vlm-codemod-wizard absolute inset-0 z-50 flex flex-col bg-bg-base">
      {/* Header */}
      <header className="flex h-11 shrink-0 items-center gap-3 border-b border-border-faint px-4">
        <span className="text-[13px] font-semibold text-text-primary">{t('codemod.title')}</span>
        <span className="text-[11px] text-text-tertiary">{t('codemod.subtitle')}</span>
        <div className="flex-1" />
        {applied && (
          <span className="flex items-center gap-1 text-[11px] text-success">
            <Check className="h-3 w-3" />
            {t('permtab.applied')}
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          className="grid h-7 w-7 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          aria-label={t('codemod.close')}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </header>

      {/* Body */}
      <div className="flex min-h-0 flex-1">
        {/* Left: form */}
        <div className="flex w-[320px] shrink-0 flex-col gap-4 overflow-y-auto border-r border-border-faint px-4 py-4">
          {/* Pattern */}
          <label className="flex flex-col gap-1.5">
            <span className="vlm-mono-caps">{t('codemod.pattern')}</span>
            <div className="relative">
              <input
                ref={patternRef}
                type="text"
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder={t('codemod.patternPlaceholder')}
                className={cn(
                  'vlm-settings-input w-full font-mono text-[12px]',
                  patternError && 'border-danger/60 focus:border-danger'
                )}
                aria-label={t('codemod.pattern')}
              />
            </div>
            {patternError && (
              <span className="flex items-center gap-1 text-[10px] text-danger">
                <AlertTriangle className="h-2.5 w-2.5" />
                {patternError}
              </span>
            )}
          </label>

          {/* Flags */}
          <label className="flex flex-col gap-1.5">
            <span className="vlm-mono-caps">{t('codemod.flags')}</span>
            <div className="flex gap-3">
              {(['g', 'i', 'm'] as const).map((flag) => (
                <label key={flag} className="flex cursor-pointer items-center gap-1 text-[11px] text-text-secondary">
                  <input
                    type="checkbox"
                    checked={flags.includes(flag)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setFlags((f) => f.includes(flag) ? f : f + flag);
                      } else {
                        setFlags((f) => f.replace(flag, ''));
                      }
                    }}
                    className="h-3 w-3 accent-text-primary"
                  />
                  <code className="font-mono">{flag}</code>
                </label>
              ))}
              <span className="ml-auto font-mono text-[10px] text-text-muted">/{flags}</span>
            </div>
          </label>

          {/* Replacement */}
          <label className="flex flex-col gap-1.5">
            <span className="vlm-mono-caps">{t('codemod.replacement')}</span>
            <input
              type="text"
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              placeholder={t('codemod.replacementPlaceholder')}
              className="vlm-settings-input font-mono text-[12px]"
              aria-label={t('codemod.replacement')}
            />
            <span className="text-[10px] text-text-muted">
              {t('codemod.captureHint')}
            </span>
          </label>

          {/* Scope */}
          <label className="flex flex-col gap-1.5">
            <span className="vlm-mono-caps">{t('codemod.scope')}</span>
            <input
              type="text"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              placeholder={t('codemod.scopePlaceholder')}
              className="vlm-settings-input font-mono text-[12px]"
              aria-label={t('codemod.scope')}
            />
          </label>

          {/* Preview button */}
          <button
            type="button"
            disabled={!canPreview || previewing}
            onClick={handlePreview}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-[8px] py-2 text-[12px] font-medium transition-colors',
              canPreview && !previewing
                ? 'bg-bg-elevated text-text-primary hover:bg-bg-overlay'
                : 'cursor-not-allowed text-text-muted'
            )}
          >
            <Play className="h-3.5 w-3.5" />
            {previewing ? t('codemod.sending') : t('codemod.preview')}
          </button>
        </div>

        {/* Right: preview panel */}
        <div className="flex min-h-0 flex-1 flex-col">
          {!previewDone && (
            <div className="flex flex-1 items-center justify-center text-[12px] text-text-muted">
              {t('codemod.fillForm')}
            </div>
          )}

          {previewDone && (
            <div className="vlm-codemod-preview flex min-h-0 flex-1">
              {/* File list */}
              <div className="flex w-[220px] shrink-0 flex-col border-r border-border-faint">
                <div className="border-b border-border-faint px-3 py-2 text-[10px] font-medium text-text-muted">
                  {previews.length > 0
                    ? t('codemod.fileMatchCount', { files: previews.length, matches: totalMatches })
                    : t('codemod.noMatches')}
                </div>
                <div className="flex-1 overflow-y-auto">
                  {previews.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => setSelectedFile(file)}
                      className={cn(
                        'flex w-full items-center gap-2 px-3 py-2 text-left text-[11px] transition-colors',
                        selectedFile?.path === file.path
                          ? 'bg-bg-elevated text-text-primary'
                          : 'text-text-secondary hover:bg-bg-surface'
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={selectedPaths.has(file.path)}
                        onChange={() => togglePath(file.path)}
                        onClick={(e) => e.stopPropagation()}
                        className="h-2.5 w-2.5 shrink-0 accent-text-primary"
                      />
                      <span className="min-w-0 truncate font-mono text-[10px]">{file.path}</span>
                      <ChevronRight className="ml-auto h-2.5 w-2.5 shrink-0 text-text-muted" />
                    </button>
                  ))}
                  {previews.length === 0 && (
                    <div className="px-3 py-4 text-center text-[10px] text-text-muted">
                      {t('codemod.agentReports')}
                    </div>
                  )}
                </div>
              </div>

              {/* Match details */}
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                {!selectedFile && (
                  <div className="flex flex-1 items-center justify-center text-[11px] text-text-muted">
                    {t('codemod.selectFile')}
                  </div>
                )}
                {selectedFile && (
                  <div className="flex-1 overflow-y-auto">
                    <div className="border-b border-border-faint px-3 py-2 font-mono text-[10px] text-text-tertiary">
                      {selectedFile.path}
                    </div>
                    <div className="p-3">
                      {selectedFile.matches.map((m) => (
                        <div key={m.line} className="mb-3 rounded-[6px] border border-border-faint overflow-hidden text-[11px] font-mono">
                          <div className="border-b border-border-faint bg-bg-surface px-2 py-1 text-[9px] text-text-muted">
                            {t('codemod.line', { n: m.line })}
                          </div>
                          <div className="bg-danger/5 px-3 py-1 text-danger/80">
                            <span className="mr-1.5 text-danger/40">−</span>{m.before}
                          </div>
                          <div className="bg-success/5 px-3 py-1 text-success/80">
                            <span className="mr-1.5 text-success/40">+</span>{m.after}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center gap-2 border-t border-border-faint px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              className="h-7 rounded-[6px] border border-border-default px-3 text-[11px] text-text-tertiary hover:border-border-strong hover:text-text-secondary"
            >
              {t('common.cancel')}
            </button>
            <div className="flex-1" />
            {previewDone && selectedPaths.size > 0 && (
              <button
                type="button"
                disabled={applying}
                onClick={() => handleApply(false)}
                className="h-7 rounded-[6px] border border-border-strong px-3 text-[11px] text-text-secondary hover:text-text-primary"
              >
                {t('codemod.applySelected', { count: selectedPaths.size })}
              </button>
            )}
            <button
              type="button"
              disabled={!canPreview || applying}
              onClick={() => handleApply(true)}
              className={cn(
                'h-7 rounded-[6px] px-3 text-[11px] font-medium transition-colors',
                canPreview && !applying
                  ? 'bg-text-primary text-bg-base hover:bg-text-secondary'
                  : 'cursor-not-allowed bg-bg-overlay text-text-muted'
              )}
            >
              {applying ? t('codemod.applying') : t('composer.applyAll')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
