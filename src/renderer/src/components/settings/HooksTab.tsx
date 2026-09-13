import { useCallback, useEffect, useRef, useState } from 'react';
import { Select } from '@/components/Select';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { SettingsDialogPortal } from './SettingsDialogPortal';
import { t } from '@/i18n';
import type {
  HookConfig,
  HookEvent,
  HookHandlerKind,
  HookCommandHandler,
  HookHttpHandler,
  HookPromptHandler,
  HookMcpToolHandler,
  HookExecutionResult,
} from '@shared/types';
import type { ProviderId } from '@shared/types';

/* ── Constants ───────────────────────────────────────────────────── */

const HOOK_EVENTS: HookEvent[] = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'PostToolBatch',
  'Stop',
  'PreCompact',
  'PostCompact',
  'PermissionRequest',
  'PermissionDenied',
  'TaskCreated',
  'TaskCompleted',
  'SubagentStart',
  'SubagentEnd',
  'FileChanged',
  'CwdChanged',
  'ConfigChange',
  'InstructionsLoaded',
  'WorktreeCreate',
];

const PROVIDER_IDS: ProviderId[] = [
  'anthropic',
  'openai',
  'google',
  'openrouter',
  'groq',
  'deepseek',
  'ollama',
];

const HANDLER_KINDS: HookHandlerKind[] = ['command', 'http', 'prompt', 'mcp_tool'];

/* ── Templates ───────────────────────────────────────────────────── */

interface HookTemplate {
  label: string;
  description: string;
  prefill: Omit<HookConfig, 'id'>;
}

const TEMPLATES: HookTemplate[] = [
  {
    label: 'Auto-format on save',
    description: 'Run Prettier after every Edit or Write',
    prefill: {
      name: 'Auto-format on save',
      description: 'Runs npx prettier --write on the changed file after each edit',
      event: 'PostToolUse',
      matcher: '^(Edit|Write)$',
      enabled: true,
      handler: {
        type: 'command',
        command: 'npx prettier --write $FILE',
        timeoutMs: 15000,
      } satisfies HookCommandHandler,
    },
  },
  {
    label: 'Block edits to .env',
    description: 'Exit 2 on any attempt to edit .env files',
    prefill: {
      name: 'Block edits to .env',
      description: 'Prevents editing any .env* file',
      event: 'PreToolUse',
      matcher: '^(Edit|Write)$',
      enabled: true,
      handler: {
        type: 'command',
        command: 'case "$FILE" in *.env*) exit 2;; esac',
      } satisfies HookCommandHandler,
    },
  },
  {
    label: 'Run tests on changed files',
    description: 'npm test --findRelatedTests after each edit',
    prefill: {
      name: 'Run tests on changed files',
      description: 'Runs Jest on the changed file after every edit',
      event: 'PostToolUse',
      matcher: '^(Edit|Write)$',
      enabled: true,
      handler: {
        type: 'command',
        command: 'npm test -- --findRelatedTests $FILE',
        timeoutMs: 60000,
      } satisfies HookCommandHandler,
    },
  },
  {
    label: 'Lint before commit',
    description: 'Block git commits if lint fails',
    prefill: {
      name: 'Lint before commit',
      description: 'Runs npm run lint and blocks the commit if it exits non-zero',
      event: 'PreToolUse',
      matcher: '^Bash$',
      enabled: true,
      handler: {
        type: 'command',
        command: 'case "$COMMAND" in *git\\ commit*) npm run lint || exit 2;; esac',
      } satisfies HookCommandHandler,
    },
  },
  {
    label: 'Backup before compact',
    description: 'Copy .vellum/sessions to .vellum/sessions.bak',
    prefill: {
      name: 'Backup before compact',
      description: 'Backs up sessions directory before each context compaction',
      event: 'PreCompact',
      matcher: '*',
      enabled: true,
      handler: {
        type: 'command',
        command: 'cp -r .vellum/sessions .vellum/sessions.bak',
        timeoutMs: 10000,
      } satisfies HookCommandHandler,
    },
  },
];

/* ── Helpers ─────────────────────────────────────────────────────── */

function relativeTime(ms: number): string {
  const delta = Date.now() - ms;
  const s = Math.floor(delta / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

/* Handler-type → weight/opacity differentiation (no hue). */
const HANDLER_META: Record<HookHandlerKind, { label: string; opacity: string }> = {
  command:  { label: 'CMD',  opacity: 'opacity-100' },
  http:     { label: 'HTTP', opacity: 'opacity-80' },
  prompt:   { label: 'AI',   opacity: 'opacity-65' },
  mcp_tool: { label: 'MCP',  opacity: 'opacity-50' },
};

/* ── Modal field primitive ───────────────────────────────────────── */

function ModalField({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <span className="vlm-mono-caps">{label}</span>
      {children}
    </div>
  );
}

/* ── Default handler for each type ──────────────────────────────── */

function defaultHandler(kind: HookHandlerKind): HookConfig['handler'] {
  switch (kind) {
    case 'command':
      return { type: 'command', command: '' };
    case 'http':
      return { type: 'http', url: '', method: 'POST' };
    case 'prompt':
      return { type: 'prompt', prompt: '' };
    case 'mcp_tool':
      return { type: 'mcp_tool', ref: '' };
  }
}

/* ── Hook edit modal ─────────────────────────────────────────────── */

interface EditModalProps {
  hook: Partial<HookConfig> & { id?: string };
  onSave: (hook: Omit<HookConfig, 'id'> & { id?: string }) => Promise<void>;
  onCancel: () => void;
}

function EditModal({ hook, onSave, onCancel }: EditModalProps) {
  const isNew = !hook.id;

  const [name, setName] = useState(hook.name ?? '');
  const [description, setDescription] = useState(hook.description ?? '');
  const [event, setEvent] = useState<HookEvent>(hook.event ?? 'PostToolUse');
  const [matcher, setMatcher] = useState(hook.matcher ?? '');
  const [enabled, setEnabled] = useState(hook.enabled ?? true);
  const [handlerKind, setHandlerKind] = useState<HookHandlerKind>(
    hook.handler?.type ?? 'command'
  );

  // Handler-specific fields
  const [command, setCommand] = useState(
    hook.handler?.type === 'command' ? hook.handler.command : ''
  );
  const [cwd, setCwd] = useState(
    hook.handler?.type === 'command' ? (hook.handler.cwd ?? '') : ''
  );
  const [cmdTimeout, setCmdTimeout] = useState(
    hook.handler?.type === 'command' ? (hook.handler.timeoutMs ?? 10000) : 10000
  );
  const [httpUrl, setHttpUrl] = useState(
    hook.handler?.type === 'http' ? hook.handler.url : ''
  );
  const [httpMethod, setHttpMethod] = useState<'POST' | 'PUT' | 'PATCH'>(
    hook.handler?.type === 'http' ? (hook.handler.method ?? 'POST') : 'POST'
  );
  const [httpTimeout, setHttpTimeout] = useState(
    hook.handler?.type === 'http' ? (hook.handler.timeoutMs ?? 10000) : 10000
  );
  const [promptText, setPromptText] = useState(
    hook.handler?.type === 'prompt' ? hook.handler.prompt : ''
  );
  const [promptModel, setPromptModel] = useState(
    hook.handler?.type === 'prompt' ? (hook.handler.model ?? '') : ''
  );
  const [promptProvider, setPromptProvider] = useState<ProviderId | ''>(
    hook.handler?.type === 'prompt' ? (hook.handler.provider ?? '') : ''
  );
  const [mcpRef, setMcpRef] = useState(
    hook.handler?.type === 'mcp_tool' ? hook.handler.ref : ''
  );
  const [mcpArgsRaw, setMcpArgsRaw] = useState(
    hook.handler?.type === 'mcp_tool' && hook.handler.args
      ? JSON.stringify(hook.handler.args, null, 2)
      : ''
  );

  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<HookExecutionResult | null>(null);
  const [testing, setTesting] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  /* Focus name on open */
  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  /* Keyboard: Escape → cancel */
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onCancel]);

  function buildHandler(): HookConfig['handler'] {
    switch (handlerKind) {
      case 'command': {
        const h: HookCommandHandler = { type: 'command', command };
        if (cwd.trim()) h.cwd = cwd.trim();
        if (cmdTimeout !== 10000) h.timeoutMs = cmdTimeout;
        return h;
      }
      case 'http': {
        const h: HookHttpHandler = { type: 'http', url: httpUrl };
        if (httpMethod !== 'POST') h.method = httpMethod;
        if (httpTimeout !== 10000) h.timeoutMs = httpTimeout;
        return h;
      }
      case 'prompt': {
        const h: HookPromptHandler = { type: 'prompt', prompt: promptText };
        if (promptModel.trim()) h.model = promptModel.trim();
        if (promptProvider) h.provider = promptProvider;
        return h;
      }
      case 'mcp_tool': {
        const h: HookMcpToolHandler = { type: 'mcp_tool', ref: mcpRef };
        if (mcpArgsRaw.trim()) {
          try {
            h.args = JSON.parse(mcpArgsRaw) as Record<string, unknown>;
          } catch {
            /* leave args undefined if JSON is invalid */
          }
        }
        return h;
      }
    }
  }

  const isValid = name.trim().length > 0;

  const handleSave = async (): Promise<void> => {
    if (!isValid) return;
    setSaving(true);
    try {
      await onSave({
        ...(hook.id ? { id: hook.id } : {}),
        name: name.trim(),
        description: description.trim() || undefined,
        event,
        matcher,
        enabled,
        handler: buildHandler(),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (): Promise<void> => {
    if (!hook.id) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await window.api.hooks.dryRun(hook.id, {
        name: 'Edit',
        input: { path: 'foo.ts' },
      });
      setTestResult(result);
    } catch {
      /* silently swallow; test UI shows nothing */
    } finally {
      setTesting(false);
    }
  };

  /* Enter on Save button submits */
  const handleKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) handleSave();
  };

  return (
    <SettingsDialogPortal>
      <div
        className="vlm-settings-dialog-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onCancel();
        }}
      >
        <div
          className="vlm-settings-dialog focus-within:outline-none"
          style={{ width: 540, maxHeight: '90vh', overflow: 'auto' }}
          onKeyDown={handleKeyDown}
          tabIndex={-1}
        >
          {/* Header */}
          <div className="flex items-center justify-between">
            <h2 className="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-text-primary">
              {isNew ? 'New hook' : 'Edit hook'}
            </h2>
            <button
              type="button"
              onClick={onCancel}
              className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
              aria-label={t('common.close')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-col gap-3">
            {/* Name + Description */}
            <div className="flex gap-3">
              <ModalField label="Name" className="flex-1">
                <input
                  ref={nameRef}
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('hookstab.namePlaceholder')}
                  className="vlm-settings-input"
                />
              </ModalField>
              <ModalField label="Enabled" className="w-auto justify-center pt-0">
                <button
                  type="button"
                  onClick={() => setEnabled((p) => !p)}
                  className={cn(
                    'mt-0.5 h-8 w-12 rounded-full border transition-colors',
                    enabled
                      ? 'border-border-strong bg-text-primary/15'
                      : 'border-border bg-bg-elevated'
                  )}
                  aria-checked={enabled}
                  role="switch"
                >
                  <span
                    className={cn(
                      'mx-auto block h-3.5 w-3.5 rounded-full transition-all',
                      enabled
                        ? 'translate-x-2 bg-text-primary'
                        : '-translate-x-2 bg-text-muted'
                    )}
                  />
                </button>
              </ModalField>
            </div>

            <ModalField label="Description">
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('hookstab.descPlaceholder')}
                className="vlm-settings-input"
              />
            </ModalField>

            <div className="flex gap-3">
              <ModalField label="Event" className="flex-1">
                <Select value={event} onChange={(v) => setEvent(v as HookEvent)} options={HOOK_EVENTS.map((ev) => ({ value: ev, label: ev }))} className="w-full" />
              </ModalField>
              <ModalField label="Matcher (regex)" className="flex-1">
                <input
                  type="text"
                  value={matcher}
                  onChange={(e) => setMatcher(e.target.value)}
                  placeholder={t('hookstab.wildcardPlaceholder')}
                  className="vlm-settings-input font-mono text-[12px]"
                />
              </ModalField>
            </div>

            {/* Handler type — 4-radio row */}
            <ModalField label="Handler type">
              <div className="flex gap-2">
                {HANDLER_KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setHandlerKind(k);
                      /* Reset to defaults only when switching types */
                      if (k !== handlerKind) {
                        const def = defaultHandler(k);
                        if (def.type === 'http') {
                          setHttpUrl('');
                          setHttpMethod('POST');
                        }
                        if (def.type === 'prompt') {
                          setPromptText('');
                          setPromptModel('');
                          setPromptProvider('');
                        }
                        if (def.type === 'mcp_tool') {
                          setMcpRef('');
                          setMcpArgsRaw('');
                        }
                      }
                    }}
                    className={cn(
                      'flex-1 rounded-md border py-1.5 font-mono text-[10.5px] uppercase tracking-[0.12em] transition-colors',
                      handlerKind === k
                        ? 'border-border-strong bg-bg-elevated text-text-primary'
                        : 'border-border bg-transparent text-text-muted hover:border-border-default hover:text-text-tertiary'
                    )}
                  >
                    {HANDLER_META[k].label}
                  </button>
                ))}
              </div>
            </ModalField>

            {/* Conditional fields per handler type */}
            {handlerKind === 'command' && (
              <>
                <ModalField label="Command">
                  <textarea
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    rows={3}
                    placeholder={t('hookstab.cmdPlaceholder')}
                    className="vlm-settings-input resize-none font-mono text-[12px] leading-relaxed"
                  />
                </ModalField>
                <div className="flex gap-3">
                  <ModalField label="Working directory" className="flex-1">
                    <input
                      type="text"
                      value={cwd}
                      onChange={(e) => setCwd(e.target.value)}
                      placeholder={t('hookstab.cwdPlaceholder')}
                      className="vlm-settings-input"
                    />
                  </ModalField>
                  <ModalField label="Timeout ms" className="w-[110px]">
                    <input
                      type="number"
                      value={cmdTimeout}
                      onChange={(e) => setCmdTimeout(Number(e.target.value))}
                      min={500}
                      step={1000}
                      className="vlm-settings-input"
                    />
                  </ModalField>
                </div>
              </>
            )}

            {handlerKind === 'http' && (
              <>
                <ModalField label="URL">
                  <input
                    type="url"
                    value={httpUrl}
                    onChange={(e) => setHttpUrl(e.target.value)}
                    placeholder="https://example.com/hook"
                    className="vlm-settings-input font-mono text-[12px]"
                  />
                </ModalField>
                <div className="flex gap-3">
                  <ModalField label="Method" className="w-[100px]">
                    <Select
                      value={httpMethod}
                      onChange={(v) => setHttpMethod(v as 'POST' | 'PUT' | 'PATCH')}
                      options={['POST', 'PUT', 'PATCH'].map((m) => ({ value: m, label: m }))}
                      className="w-full"
                      menuWidth={120}
                    />
                  </ModalField>
                  <ModalField label="Timeout ms" className="flex-1">
                    <input
                      type="number"
                      value={httpTimeout}
                      onChange={(e) => setHttpTimeout(Number(e.target.value))}
                      min={500}
                      step={1000}
                      className="vlm-settings-input"
                    />
                  </ModalField>
                </div>
              </>
            )}

            {handlerKind === 'prompt' && (
              <>
                <ModalField label="Prompt">
                  <textarea
                    value={promptText}
                    onChange={(e) => setPromptText(e.target.value)}
                    rows={4}
                    placeholder={t('hookstab.promptPlaceholder')}
                    className="vlm-settings-input resize-none font-mono text-[12px] leading-relaxed"
                  />
                </ModalField>
                <div className="flex gap-3">
                  <ModalField label="Model" className="flex-1">
                    <input
                      type="text"
                      value={promptModel}
                      onChange={(e) => setPromptModel(e.target.value)}
                      placeholder={t('hookstab.modelPlaceholder')}
                      className="vlm-settings-input"
                    />
                  </ModalField>
                  <ModalField label="Provider" className="flex-1">
                    <Select
                      value={promptProvider}
                      onChange={(v) => setPromptProvider(v as ProviderId | '')}
                      options={[{ value: '', label: t('hookstab.auto') }, ...PROVIDER_IDS.map((p) => ({ value: p, label: p }))]}
                      className="w-full"
                    />
                  </ModalField>
                </div>
              </>
            )}

            {handlerKind === 'mcp_tool' && (
              <>
                <ModalField label="Tool ref (server::tool)">
                  <input
                    type="text"
                    value={mcpRef}
                    onChange={(e) => setMcpRef(e.target.value)}
                    placeholder="filesystem::read_file"
                    className="vlm-settings-input font-mono text-[12px]"
                  />
                </ModalField>
                <ModalField label="Args (JSON)">
                  <textarea
                    value={mcpArgsRaw}
                    onChange={(e) => setMcpArgsRaw(e.target.value)}
                    rows={4}
                    placeholder='{ "key": "value" }'
                    className="vlm-settings-input resize-none font-mono text-[12px] leading-relaxed"
                  />
                </ModalField>
              </>
            )}
          </div>

          {/* Test result */}
          {testResult && (
            <div
              className={cn(
                'rounded-md border px-3 py-2 font-mono text-[11px]',
                testResult.outcome === 'allow' && 'border-success/30 bg-success/5 text-success',
                testResult.outcome === 'block' &&
                  'border-text-primary/20 bg-bg-overlay text-text-primary',
                testResult.outcome === 'error' && 'border-danger/30 bg-danger/5 text-danger',
                testResult.outcome === 'noop' && 'border-border-faint bg-bg-elevated text-text-muted',
                testResult.outcome === 'transform' &&
                  'border-border bg-bg-elevated text-text-secondary'
              )}
            >
              <span className="uppercase tracking-[0.12em]">{testResult.outcome}</span>
              {testResult.reason && (
                <span className="ml-2 text-text-tertiary">— {testResult.reason}</span>
              )}
              <span className="ml-2 text-text-muted">{testResult.durationMs}ms</span>
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center justify-between">
            <div className="text-[10.5px] text-text-muted">
              {isNew ? (
                <span className="font-mono uppercase tracking-[0.12em]">{t('hookstab.saveHint')}</span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {!isNew && (
                <button
                  type="button"
                  onClick={handleTest}
                  disabled={testing}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-[12px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary disabled:opacity-50"
                >
                  <Zap className="h-3 w-3" />
                  {testing ? 'Testing…' : 'Test'}
                </button>
              )}
              <button
                type="button"
                onClick={onCancel}
                className="h-8 rounded-md border border-border px-3 text-[12px] text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={!isValid || saving}
                className="vlm-cta h-8 px-3 text-[12px]"
              >
                {saving ? (
                  'Saving…'
                ) : (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    {t('common.save')}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </SettingsDialogPortal>
  );
}

/* ── Hook card ───────────────────────────────────────────────────── */

interface HookCardProps {
  hook: HookConfig;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: () => void;
}

function HookCard({ hook, onEdit, onDelete, onToggle }: HookCardProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const handlerMeta = HANDLER_META[hook.handler.type];

  const handleDelete = (): void => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    onDelete();
  };

  return (
    <article
      className={cn('vlm-hook-card group', !hook.enabled && 'opacity-50')}
    >
      <div className="flex items-start gap-3">
        {/* Toggle dot */}
        <button
          type="button"
          onClick={onToggle}
          title={hook.enabled ? 'Disable hook' : 'Enable hook'}
          className={cn(
            'mt-[3px] h-2 w-2 shrink-0 rounded-full transition-all',
            hook.enabled
              ? 'bg-text-primary shadow-[0_0_6px_rgba(255,255,255,0.28)]'
              : 'bg-border-strong'
          )}
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="truncate font-display text-[13px] font-semibold tracking-[-0.01em] text-text-primary">
              {hook.name}
            </h3>
            {/* Event chip */}
            <span className="vlm-hook-event-chip">{hook.event}</span>
            {/* Handler chip */}
            <span className={cn('vlm-hook-handler-chip', handlerMeta.opacity)}>
              {handlerMeta.label}
            </span>
            {/* Matcher chip — only if non-empty and non-wildcard */}
            {hook.matcher && hook.matcher !== '*' && (
              <span className="inline-block rounded px-1.5 py-0.5 font-mono text-[9.5px] tracking-[0.04em] text-text-muted"
                style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}
              >
                {hook.matcher}
              </span>
            )}
          </div>
          {hook.description && (
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-text-secondary">
              {hook.description}
            </p>
          )}
        </div>

        {/* Hover actions */}
        <div className="flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            onClick={onEdit}
            className="grid h-6 w-6 place-items-center rounded text-text-muted hover:bg-bg-overlay hover:text-text-primary"
            title={t('common.edit')}
            aria-label={`Edit hook: ${hook.name}`}
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className={cn(
              'grid h-6 w-6 place-items-center rounded text-text-muted transition-colors',
              confirmDelete
                ? 'bg-danger/10 text-danger'
                : 'hover:bg-bg-overlay hover:text-danger'
            )}
            title={confirmDelete ? 'Click again to delete' : 'Delete'}
            aria-label={confirmDelete ? `Confirm delete hook: ${hook.name}` : `Delete hook: ${hook.name}`}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>
    </article>
  );
}

/* ── Recently fired feed ─────────────────────────────────────────── */

interface FiredEvent {
  ts: number;
  event: HookEvent;
  hookName: string;
  outcome: HookExecutionResult['outcome'];
  durationMs: number;
}

function RecentActivity() {
  const [events, setEvents] = useState<FiredEvent[]>([]);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    const unsub = window.api.hooks.onFired(({ event, result, hookName }) => {
      setEvents((prev) => [
        { ts: Date.now(), event, hookName, outcome: result.outcome, durationMs: result.durationMs },
        ...prev.slice(0, 19),
      ]);
    });
    return unsub;
  }, []);

  if (events.length === 0) return null;

  return (
    <div className="mt-4 border-t border-border-faint pt-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.16em] text-text-muted hover:text-text-tertiary"
        >
          {open ? (
            <ChevronDown className="h-3 w-3" />
          ) : (
            <ChevronRight className="h-3 w-3" />
          )}
          Recent activity
          <span className="rounded-full bg-bg-elevated px-1.5 py-0.5 text-[9.5px] text-text-muted">
            {events.length}
          </span>
        </button>
        <div className="h-px flex-1 bg-border-faint" />
        {open && (
          <button
            type="button"
            onClick={() => setEvents([])}
            className="font-mono text-[10px] uppercase tracking-[0.12em] text-text-muted hover:text-text-tertiary"
          >
            {t('terminal.clear')}
          </button>
        )}
      </div>

      {open && (
        <div className="mt-3 flex flex-col gap-1">
          {events.map((ev, i) => (
            <div
              key={i}
              className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-bg-elevated"
            >
              <span className="font-mono text-[10px] tabular-nums text-text-muted">
                {relativeTime(ev.ts)}
              </span>
              <span className="font-mono text-[10.5px] text-text-tertiary">{ev.event}</span>
              <span className="min-w-0 flex-1 truncate text-[11px] text-text-secondary">
                {ev.hookName}
              </span>
              <span className={cn('vlm-hook-outcome-chip', `is-${ev.outcome}`)}>
                {ev.outcome}
              </span>
              <span className="font-mono text-[9.5px] tabular-nums text-text-muted">
                {ev.durationMs}ms
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Templates popover ───────────────────────────────────────────── */

interface TemplatesPopoverProps {
  onSelect: (prefill: Omit<HookConfig, 'id'>) => void;
}

function TemplatesPopover({ onSelect }: TemplatesPopoverProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const handleClickOutside = useCallback(
    (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    },
    []
  );

  useEffect(() => {
    if (open) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open, handleClickOutside]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary"
      >
        {t('hookstab.templates')}
        <ChevronDown className={cn('h-3 w-3 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div
          className="vlm-surface-card absolute right-0 top-full z-40 mt-1 flex flex-col gap-0 overflow-hidden py-1"
          style={{ minWidth: 260 }}
        >
          {TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => {
                onSelect(tpl.prefill);
                setOpen(false);
              }}
              className="flex flex-col gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-bg-elevated"
            >
              <span className="text-[12.5px] font-medium text-text-primary">
                {tpl.label}
              </span>
              <span className="text-[11px] text-text-muted">{tpl.description}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Main export ─────────────────────────────────────────────────── */

export function HooksTab() {
  const [hooks, setHooks] = useState<HookConfig[] | null>(null);
  const [editingHook, setEditingHook] = useState<
    (Partial<HookConfig> & { id?: string }) | null
  >(null);

  useEffect(() => {
    window.api.hooks.list().then(setHooks);
    const unsub = window.api.hooks.onChanged(setHooks);
    return unsub;
  }, []);

  const handleSave = async (
    hook: Omit<HookConfig, 'id'> & { id?: string }
  ): Promise<void> => {
    await window.api.hooks.save(hook);
    setEditingHook(null);
  };

  const handleDelete = async (id: string): Promise<void> => {
    setHooks((prev) => (prev ? prev.filter((h) => h.id !== id) : prev));
    await window.api.hooks.delete(id);
  };

  const handleEditClick = async (id: string): Promise<void> => {
    const full = await window.api.hooks.get(id);
    if (full) setEditingHook(full);
  };

  const handleToggle = async (hook: HookConfig): Promise<void> => {
    await window.api.hooks.save({ ...hook, enabled: !hook.enabled });
  };

  const handleTemplateSelect = (prefill: Omit<HookConfig, 'id'>): void => {
    setEditingHook(prefill);
  };

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="shrink-0 border-b border-border-faint px-5 py-4">
        <div className="flex items-baseline gap-3">
          <h2 className="vlm-mono-caps !text-text-secondary">{t('hookstab.title')}</h2>
          {hooks !== null && (
            <span className="font-mono text-[10.5px] text-text-muted">
              {hooks.length} {hooks.length === 1 ? 'hook' : 'hooks'}
              {hooks.filter((h) => !h.enabled).length > 0 &&
                ` · ${hooks.filter((h) => !h.enabled).length} disabled`}
            </span>
          )}
          <div className="h-px flex-1 bg-border-faint" />
          <TemplatesPopover onSelect={handleTemplateSelect} />
          <button
            type="button"
            onClick={() => setEditingHook({})}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 font-mono text-[10.5px] text-text-tertiary transition-colors hover:border-border-strong hover:text-text-primary"
          >
            + New hook
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {!hooks ? (
          <div className="flex h-full items-center justify-center">
            <span className="font-mono text-[11px] text-text-muted">{t('common.loading')}</span>
          </div>
        ) : hooks.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3">
            <p className="max-w-[300px] text-center text-[12px] leading-relaxed text-text-muted">
              No hooks yet. Pick a template above or click{' '}
              <span className="font-mono text-text-tertiary">+ New hook</span>.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              {hooks.map((hook) => (
                <HookCard
                  key={hook.id}
                  hook={hook}
                  onEdit={() => handleEditClick(hook.id)}
                  onDelete={() => handleDelete(hook.id)}
                  onToggle={() => handleToggle(hook)}
                />
              ))}
            </div>
            <RecentActivity />
          </>
        )}
      </div>

      {/* Edit / new modal */}
      {editingHook !== null && (
        <EditModal
          hook={editingHook}
          onSave={handleSave}
          onCancel={() => setEditingHook(null)}
        />
      )}
    </div>
  );
}
