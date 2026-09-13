import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { SettingsDialogPortal } from './SettingsDialogPortal';
import type { MCPServerConfig, MCPServerStatus } from '@shared/types';
import { t } from '@/i18n';

// ── Helpers ───────────────────────────────────────────────────────────────────

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-baseline gap-3">
      <h2 className="vlm-mono-caps !text-text-tertiary">{children}</h2>
      <div className="h-px flex-1 bg-border-faint" />
    </div>
  );
}

type StatusDot = 'disconnected' | 'connecting' | 'connected' | 'error';

function Dot({ state }: { state: StatusDot }) {
  const color: Record<StatusDot, string> = {
    disconnected: 'bg-text-muted',
    connecting: 'bg-warning animate-pulse',
    connected: 'bg-success',
    error: 'bg-danger'
  };
  const glow: Record<StatusDot, string> = {
    disconnected: '',
    connecting: '',
    connected: '0 0 6px rgba(80,227,194,0.55)',
    error: '0 0 6px rgba(238,0,0,0.45)'
  };
  return (
    <span
      className={cn('h-2 w-2 rounded-full shrink-0', color[state])}
      style={glow[state] ? { boxShadow: glow[state] } : undefined}
    />
  );
}

function TransportChip({ transport }: { transport: 'stdio' | 'sse' }) {
  return (
    <span
      className="rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.12em]"
      style={{
        background: transport === 'stdio'
          ? 'rgba(120,120,200,0.18)'
          : 'rgba(80,180,220,0.18)',
        color: transport === 'stdio' ? '#a0a0e0' : '#50c8dc',
        border: `1px solid ${transport === 'stdio' ? 'rgba(120,120,200,0.3)' : 'rgba(80,180,220,0.3)'}`
      }}
    >
      {transport}
    </span>
  );
}

// ── Blank config factory ──────────────────────────────────────────────────────

function blankConfig(): MCPServerConfig {
  return {
    name: '',
    transport: 'stdio',
    command: '',
    args: [],
    env: {},
    url: '',
    enabled: true
  };
}

// ── Edit modal ────────────────────────────────────────────────────────────────

function EditModal({
  initial,
  onSave,
  onClose
}: {
  initial: MCPServerConfig;
  onSave: (cfg: MCPServerConfig) => void;
  onClose: () => void;
}) {
  const [cfg, setCfg] = useState<MCPServerConfig>({ ...initial });
  const [envText, setEnvText] = useState(
    Object.entries(initial.env ?? {}).map(([k, v]) => `${k}=${v}`).join('\n')
  );
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  function parseEnv(text: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const line of text.split('\n')) {
      const eq = line.indexOf('=');
      if (eq < 1) continue;
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim();
      if (k) out[k] = v;
    }
    return out;
  }

  function handleSave() {
    if (!cfg.name.trim()) return;
    onSave({ ...cfg, env: parseEnv(envText) });
  }

  const isStdio = cfg.transport === 'stdio';

  return (
    <SettingsDialogPortal>
      <div className="vlm-settings-dialog-backdrop">
        <div className="vlm-settings-dialog" role="dialog" aria-modal="true" style={{ width: 520 }}>
          {/* Header */}
          <div className="mb-4 flex items-center justify-between">
            <h3 className="font-display text-[14px] font-semibold tracking-[-0.01em] text-text-primary">
              {initial.name ? t('mcptab.editServer') : t('mcptab.newServer')}
            </h3>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="grid h-7 w-7 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-col gap-3">
            {/* Name */}
            <label className="flex flex-col gap-1">
              <span className="vlm-mono-caps text-[10px] !text-text-muted">{t('agentstab.name')}</span>
              <input
                ref={nameRef}
                type="text"
                value={cfg.name}
                onChange={(e) => setCfg((c) => ({ ...c, name: e.target.value }))}
                placeholder={t('mcptab.namePlaceholder')}
                className="h-8 rounded-md border border-border bg-bg-elevated px-2.5 text-[12.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              />
            </label>

            {/* Transport */}
            <div className="flex flex-col gap-1">
              <span className="vlm-mono-caps text-[10px] !text-text-muted">{t('mcptab.transport')}</span>
              <div className="flex gap-3">
                {(['stdio', 'sse'] as const).map((tp) => (
                  <label key={tp} className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="transport"
                      checked={cfg.transport === tp}
                      onChange={() => setCfg((c) => ({ ...c, transport: tp }))}
                      className="accent-text-primary"
                    />
                    <span className="text-[12.5px] text-text-secondary">{tp}</span>
                  </label>
                ))}
              </div>
            </div>

            {isStdio ? (
              <>
                {/* Command */}
                <label className="flex flex-col gap-1">
                  <span className="vlm-mono-caps text-[10px] !text-text-muted">{t('mcptab.command')}</span>
                  <input
                    type="text"
                    value={cfg.command ?? ''}
                    onChange={(e) => setCfg((c) => ({ ...c, command: e.target.value }))}
                    placeholder={t('mcptab.commandPlaceholder')}
                    className="h-8 rounded-md border border-border bg-bg-elevated px-2.5 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                  />
                </label>

                {/* Args */}
                <label className="flex flex-col gap-1">
                  <span className="vlm-mono-caps text-[10px] !text-text-muted">{t('mcptab.args')}</span>
                  <input
                    type="text"
                    value={(cfg.args ?? []).join(' ')}
                    onChange={(e) =>
                      setCfg((c) => ({ ...c, args: e.target.value.split(' ').filter(Boolean) }))
                    }
                    placeholder={t('mcptab.argsPlaceholder')}
                    className="h-8 rounded-md border border-border bg-bg-elevated px-2.5 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                  />
                </label>
              </>
            ) : (
              <label className="flex flex-col gap-1">
                <span className="vlm-mono-caps text-[10px] !text-text-muted">{t('mcptab.url')}</span>
                <input
                  type="url"
                  value={cfg.url ?? ''}
                  onChange={(e) => setCfg((c) => ({ ...c, url: e.target.value }))}
                  placeholder={t('mcptab.urlPlaceholder')}
                  className="h-8 rounded-md border border-border bg-bg-elevated px-2.5 font-mono text-[12px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
                />
              </label>
            )}

            {/* Env */}
            <label className="flex flex-col gap-1">
              <span className="vlm-mono-caps text-[10px] !text-text-muted">
                {t('mcptab.envVars')}
              </span>
              <textarea
                value={envText}
                onChange={(e) => setEnvText(e.target.value)}
                rows={3}
                placeholder={'GITHUB_TOKEN=ghp_...\nAPI_KEY=sk-...'}
                className="resize-none rounded-md border border-border bg-bg-elevated px-2.5 py-2 font-mono text-[11.5px] text-text-primary outline-none placeholder:text-text-muted focus:border-border-strong"
              />
            </label>

            {/* Enabled toggle */}
            <div className="flex items-center justify-between py-1">
              <span className="text-[13px] text-text-primary">{t('mcptab.enabled')}</span>
              <button
                type="button"
                role="switch"
                aria-checked={cfg.enabled}
                onClick={() => setCfg((c) => ({ ...c, enabled: !c.enabled }))}
                className={cn(
                  'relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150',
                  cfg.enabled
                    ? 'bg-text-primary'
                    : 'border border-border-strong bg-bg-overlay'
                )}
              >
                <span
                  className={cn(
                    'absolute top-0.5 h-4 w-4 rounded-full bg-bg-base shadow transition-transform duration-150',
                    cfg.enabled ? 'translate-x-4' : 'translate-x-0.5'
                  )}
                />
              </button>
            </div>
          </div>

          {/* Footer */}
          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 items-center rounded-md border border-border-faint px-3 text-[12px] text-text-tertiary hover:border-border hover:text-text-secondary"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={!cfg.name.trim()}
              className="vlm-cta h-8 px-4 text-[12px] disabled:opacity-40"
            >
              {t('common.save')}
            </button>
          </div>
        </div>
      </div>
    </SettingsDialogPortal>
  );
}

// ── ServerCard ────────────────────────────────────────────────────────────────

function ServerCard({
  config,
  status,
  onEdit,
  onRestart,
  onDelete
}: {
  config: MCPServerConfig;
  status: MCPServerStatus | undefined;
  onEdit: () => void;
  onRestart: () => void;
  onDelete: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const state = status?.state ?? 'disconnected';

  function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
      return;
    }
    onDelete();
  }

  return (
    <article className="vlm-surface-card px-3 py-2.5">
      <div className="flex items-center gap-2.5">
        <Dot state={state} />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-display text-[13px] font-semibold tracking-[-0.01em] text-text-primary truncate">
              {config.name}
            </span>
            <TransportChip transport={config.transport} />
            {!config.enabled && (
              <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-text-muted">
                disabled
              </span>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-2">
            <span className="font-mono text-[11px] text-text-muted truncate">
              {config.transport === 'stdio'
                ? [config.command, ...(config.args ?? [])].filter(Boolean).join(' ')
                : config.url ?? ''}
            </span>
            {state === 'connected' && status && (
              <span className="shrink-0 font-mono text-[10px] text-text-tertiary">
                {t('agentstab.toolCount', { count: status.toolCount })}
              </span>
            )}
            {state === 'error' && status?.lastError && (
              <span className="shrink-0 font-mono text-[10px] text-danger truncate max-w-[200px]" title={status.lastError}>
                {status.lastError}
              </span>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onEdit}
            title={t('common.edit')}
            aria-label={t('common.edit')}
            className="grid h-7 w-7 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRestart}
            title={t('mcptab.restart')}
            aria-label={t('mcptab.restart')}
            className="grid h-7 w-7 place-items-center rounded text-text-tertiary hover:bg-bg-elevated hover:text-text-primary"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={handleDelete}
            title={confirmDelete ? t('mcptab.confirmHint') : t('common.delete')}
            aria-label={confirmDelete ? t('mcptab.confirmHint') : t('common.delete')}
            className={cn(
              'grid h-7 w-7 place-items-center rounded transition-colors',
              confirmDelete
                ? 'bg-[rgba(238,0,0,0.12)] text-danger'
                : 'text-text-tertiary hover:bg-bg-elevated hover:text-danger'
            )}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </article>
  );
}

// ── MCPTab ────────────────────────────────────────────────────────────────────

export function MCPTab() {
  const [configs, setConfigs] = useState<MCPServerConfig[]>([]);
  const [statuses, setStatuses] = useState<Map<string, MCPServerStatus>>(new Map());
  const [editing, setEditing] = useState<MCPServerConfig | null>(null);
  const [isNew, setIsNew] = useState(false);

  useEffect(() => {
    void window.api.mcp.listServers()
      .then((list) => setConfigs(list))
      .catch(() => setConfigs([]));

    const unsub = window.api.mcp.onStatusUpdate((status) => {
      setStatuses((prev) => new Map(prev).set(status.name, status));
    });
    return unsub;
  }, []);

  async function handleSave(cfg: MCPServerConfig) {
    await window.api.mcp.saveServer(cfg);
    const list = await window.api.mcp.listServers();
    setConfigs(list);
    setEditing(null);
    setIsNew(false);
  }

  async function handleDelete(name: string) {
    await window.api.mcp.deleteServer(name);
    setConfigs((prev) => prev.filter((c) => c.name !== name));
    setStatuses((prev) => {
      const next = new Map(prev);
      next.delete(name);
      return next;
    });
  }

  async function handleRestart(name: string) {
    await window.api.mcp.restart(name);
  }

  function openNew() {
    setEditing(blankConfig());
    setIsNew(true);
  }

  function openEdit(cfg: MCPServerConfig) {
    setEditing({ ...cfg });
    setIsNew(false);
  }

  return (
    <div className="w-full">
      <div className="w-full">
        <div className="mb-6">
          <h2 className="text-[17px] font-medium tracking-[-0.015em] text-text-primary">{t('mcptab.title')}</h2>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            {t('mcptab.desc')}
          </p>
        </div>

        {configs.length === 0 ? (
          <div className="vlm-surface-card flex flex-col items-center gap-3 py-10 text-center">
            <p className="text-[12.5px] text-text-tertiary">{t('mcptab.noServers')}</p>
            <button
              type="button"
              onClick={openNew}
              className="vlm-cta h-8 px-4 text-[12px]"
            >
              <Plus className="h-3.5 w-3.5" />
              {t('mcptab.addServer')}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {configs.map((cfg) => (
              <ServerCard
                key={cfg.name}
                config={cfg}
                status={statuses.get(cfg.name)}
                onEdit={() => openEdit(cfg)}
                onRestart={() => void handleRestart(cfg.name)}
                onDelete={() => void handleDelete(cfg.name)}
              />
            ))}
            <button
              type="button"
              onClick={openNew}
              className="mt-1 inline-flex h-8 items-center gap-1.5 self-start rounded-md border border-border-faint px-3 text-[12px] text-text-tertiary hover:border-border hover:text-text-secondary"
            >
              <Plus className="h-3.5 w-3.5" />
              {t('mcptab.newServer')}
            </button>
          </div>
        )}

        {/* Marketplace placeholder */}
        <div className="mt-8">
          <SectionHeading>{t('mcptab.discover')}</SectionHeading>
          <div className="vlm-surface-card flex items-center justify-between px-3 py-3">
            <div>
              <div className="text-[13px] font-medium text-text-primary">{t('mcptab.marketplace')}</div>
              <div className="mt-0.5 text-[11.5px] text-text-tertiary">
                {t('mcptab.marketplaceDesc')}
              </div>
            </div>
            <button
              type="button"
              onClick={() => window.open('https://github.com/modelcontextprotocol/servers', '_blank')}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border-faint px-2 text-[11px] text-text-tertiary hover:border-border hover:text-text-secondary"
            >
              {t('mcptab.browse')}
              <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Edit modal */}
      {editing !== null && (
        <EditModal
          initial={editing}
          onSave={(cfg) => void handleSave(cfg)}
          onClose={() => {
            setEditing(null);
            setIsNew(false);
          }}
        />
      )}
    </div>
  );
}

