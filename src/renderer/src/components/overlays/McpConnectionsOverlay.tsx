import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronRight,
  Loader2,
  Plug,
  Power,
  RefreshCw,
  Settings2,
  Download,
  X
} from 'lucide-react';
import type {
  MCPServerConfig,
  MCPServerStatus,
  McpCatalogEntry,
  McpToolSummary
} from '@shared/types';
import { toast } from '@/lib/toast';
import { unwrapIpcError } from '@/lib/ipc-error';
import { useT } from '@/i18n';

/**
 * McpConnectionsOverlay — every MCP server this workspace has, what state it
 * is in, what it brought, and the three things you ever want to do about it:
 * reconnect, disconnect, turn off.
 *
 * It replaces the `0/1 MCP` pill under the composer (user call 2026-09-14).
 * That pill spent a permanent line of chrome on a number, could only ever
 * open settings, and lied besides: it assumed `disconnected` until a status
 * broadcast happened to arrive, so a connected server read as 0/1. Reached
 * with `/mcp`, which is where the rest of this app's operations live.
 */

type Busy = Record<string, 'restart' | 'stop' | 'start' | 'install' | undefined>;

function StateDot({ state }: { state: MCPServerStatus['state'] }) {
  const color =
    state === 'connected'
      ? 'var(--success)'
      : state === 'error'
        ? 'var(--danger)'
        : state === 'connecting'
          ? 'var(--warning)'
          : 'var(--text-muted)';
  return (
    <span
      className={`vlm-mcp-dot${state === 'connecting' ? ' is-pulsing' : ''}`}
      style={{ background: color }}
      aria-hidden
    />
  );
}

export function McpConnectionsOverlay() {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const [configs, setConfigs] = useState<MCPServerConfig[]>([]);
  const [statuses, setStatuses] = useState<Record<string, MCPServerStatus>>({});
  const [tools, setTools] = useState<McpToolSummary[]>([]);
  const [catalog, setCatalog] = useState<McpCatalogEntry[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>({});

  const load = useCallback(async () => {
    const [cfgs, sts, tls, cat] = await Promise.all([
      window.api.mcp.listServers().catch(() => []),
      window.api.mcp.statuses().catch(() => []),
      window.api.mcp.listTools().catch(() => []),
      window.api.mcpCatalog.list().catch(() => [])
    ]);
    setConfigs(cfgs);
    setStatuses(Object.fromEntries(sts.map((s) => [s.name, s])));
    setTools(tls);
    setCatalog(cat);
  }, []);

  useEffect(() => {
    const openPanel = (): void => {
      setOpen(true);
      void load();
    };
    window.addEventListener('vlm:open-mcp', openPanel);
    return () => window.removeEventListener('vlm:open-mcp', openPanel);
  }, [load]);

  // Live while the panel is open — a reconnect is watched, not refreshed.
  useEffect(() => {
    if (!open) return;
    const unsub = window.api.mcp.onStatusUpdate((status) => {
      setStatuses((prev) => ({ ...prev, [status.name]: status }));
      // A server that just connected brought its tools with it.
      if (status.state === 'connected' || status.state === 'disconnected') {
        void window.api.mcp.listTools().then(setTools).catch(() => undefined);
      }
    });
    return () => unsub();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const toolsByServer = useMemo(() => {
    const map = new Map<string, McpToolSummary[]>();
    for (const t of tools) {
      const list = map.get(t.serverName) ?? [];
      list.push(t);
      map.set(t.serverName, list);
    }
    return map;
  }, [tools]);

  const act = async (
    name: string,
    kind: NonNullable<Busy[string]>,
    fn: () => Promise<void>
  ): Promise<void> => {
    setBusy((b) => ({ ...b, [name]: kind }));
    try {
      await fn();
      await load();
    } catch (err) {
      toast.error(unwrapIpcError(err));
      await load();
    } finally {
      setBusy((b) => ({ ...b, [name]: undefined }));
    }
  };

  if (!open) return null;

  const notInstalled = catalog.filter((c) => !configs.some((cfg) => cfg.name === c.id));

  return createPortal(
    <div
      className="vlm-quickfile-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      role="dialog"
      aria-modal="true"
      aria-label={tt('mcpPanel.title')}
    >
      <div className="vlm-mcp-panel">
        <header className="vlm-mcp-head">
          <Plug size={13} strokeWidth={1.8} aria-hidden />
          <span className="flex-1">{tt('mcpPanel.title')}</span>
          <button
            type="button"
            className="vlm-mcp-icon-btn"
            onClick={() => void load()}
            title={tt('mcpPanel.refresh')}
            aria-label={tt('mcpPanel.refresh')}
          >
            <RefreshCw size={12} strokeWidth={1.9} aria-hidden />
          </button>
          <button
            type="button"
            className="vlm-mcp-icon-btn"
            onClick={() => {
              setOpen(false);
              document.dispatchEvent(
                new CustomEvent('vlm:open-settings', { detail: { tab: 'mcp' } })
              );
            }}
            title={tt('mcpPanel.configure')}
            aria-label={tt('mcpPanel.configure')}
          >
            <Settings2 size={12} strokeWidth={1.9} aria-hidden />
          </button>
          <button
            type="button"
            className="vlm-mcp-icon-btn"
            onClick={() => setOpen(false)}
            title={tt('common.cancel')}
            aria-label={tt('common.cancel')}
          >
            <X size={12} strokeWidth={2} aria-hidden />
          </button>
        </header>

        {configs.length === 0 && notInstalled.length === 0 ? (
          <p className="vlm-mcp-empty">{tt('mcpPanel.none')}</p>
        ) : null}

        <ul className="vlm-mcp-list">
          {configs.map((cfg) => {
            const status = statuses[cfg.name] ?? {
              name: cfg.name,
              state: cfg.enabled ? ('disconnected' as const) : ('disconnected' as const),
              toolCount: 0
            };
            const serverTools = toolsByServer.get(cfg.name) ?? [];
            const isOpen = expanded === cfg.name;
            const working = busy[cfg.name];
            const endpoint =
              cfg.transport === 'stdio'
                ? [cfg.command, ...(cfg.args ?? [])].filter(Boolean).join(' ')
                : cfg.url ?? '';
            return (
              <li key={cfg.name} className="vlm-mcp-row">
                <div className="vlm-mcp-row-head">
                  <StateDot state={cfg.enabled ? status.state : 'disconnected'} />
                  <button
                    type="button"
                    className="vlm-mcp-name"
                    onClick={() => setExpanded(isOpen ? null : cfg.name)}
                    aria-expanded={isOpen}
                  >
                    <span className="truncate">{cfg.name}</span>
                    <span className="vlm-mcp-transport">{cfg.transport}</span>
                    {/* Whose server this is: yours in every project, or this
                        repository's. The distinction decides where a change
                        lands, so it is shown rather than implied. */}
                    <span className="vlm-mcp-transport">
                      {cfg.scope === 'workspace' ? tt('mcpPanel.scopeProject') : tt('mcpPanel.scopeGlobal')}
                    </span>
                    {/* The count the pill used to carry, where it means
                        something: how much this connection is contributing. */}
                    {cfg.enabled && status.state === 'connected' && (
                      <span className="vlm-mcp-count">
                        {tt('mcpPanel.toolCount', { count: serverTools.length || status.toolCount })}
                      </span>
                    )}
                    {!cfg.enabled && <span className="vlm-mcp-off">{tt('mcpPanel.disabled')}</span>}
                    <ChevronRight
                      size={12}
                      className={`vlm-mcp-chev${isOpen ? ' is-open' : ''}`}
                      aria-hidden
                    />
                  </button>
                  <div className="vlm-mcp-actions">
                    <button
                      type="button"
                      className="vlm-mcp-icon-btn"
                      disabled={working !== undefined || !cfg.enabled}
                      onClick={() =>
                        void act(cfg.name, 'restart', () => window.api.mcp.restart(cfg.name))
                      }
                      title={tt('mcpPanel.reconnect')}
                      aria-label={tt('mcpPanel.reconnect')}
                    >
                      {working === 'restart' ? (
                        <Loader2 size={12} className="animate-spin" aria-hidden />
                      ) : (
                        <RefreshCw size={12} strokeWidth={1.9} aria-hidden />
                      )}
                    </button>
                    <button
                      type="button"
                      className="vlm-mcp-icon-btn"
                      disabled={working !== undefined}
                      onClick={() =>
                        void act(cfg.name, cfg.enabled ? 'stop' : 'start', () =>
                          // Enabled is the persisted decision; start/stop alone
                          // is undone by the next launch, which is not what
                          // "turn this off" means.
                          window.api.mcp.saveServer({ ...cfg, enabled: !cfg.enabled })
                        )
                      }
                      title={cfg.enabled ? tt('mcpPanel.disconnect') : tt('mcpPanel.connect')}
                      aria-label={cfg.enabled ? tt('mcpPanel.disconnect') : tt('mcpPanel.connect')}
                    >
                      {working === 'stop' || working === 'start' ? (
                        <Loader2 size={12} className="animate-spin" aria-hidden />
                      ) : (
                        <Power size={12} strokeWidth={1.9} aria-hidden />
                      )}
                    </button>
                  </div>
                </div>
                <div className="vlm-mcp-endpoint" title={endpoint}>
                  {endpoint}
                </div>
                {cfg.enabled && status.state === 'error' && status.lastError && (
                  <p className="vlm-mcp-error">{tt('mcp.couldNotConnect', { detail: status.lastError })}</p>
                )}
                {isOpen && (
                  <ul className="vlm-mcp-tools">
                    {serverTools.length === 0 ? (
                      <li className="vlm-mcp-tool is-empty">{tt('mcpPanel.noTools')}</li>
                    ) : (
                      serverTools.map((t) => (
                        <li key={t.toolName} className="vlm-mcp-tool" title={t.description ?? ''}>
                          <span className="vlm-mcp-tool-name">{t.toolName}</span>
                          <span className="truncate">{t.description ?? ''}</span>
                        </li>
                      ))
                    )}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>

        {notInstalled.length > 0 && (
          <>
            <div className="vlm-mcp-section">{tt('mcpPanel.available')}</div>
            <ul className="vlm-mcp-list">
              {notInstalled.map((entry) => (
                <li key={entry.id} className="vlm-mcp-row">
                  <div className="vlm-mcp-row-head">
                    <StateDot state="disconnected" />
                    <span className="vlm-mcp-name is-static">
                      <span className="truncate">{entry.name}</span>
                      <span className="vlm-mcp-transport">{entry.publisher}</span>
                    </span>
                    <div className="vlm-mcp-actions">
                      <button
                        type="button"
                        className="vlm-mcp-icon-btn"
                        disabled={busy[entry.id] !== undefined}
                        onClick={() =>
                          void act(entry.id, 'install', () =>
                            window.api.mcpCatalog.install(entry.id)
                          )
                        }
                        title={tt('git.install')}
                        aria-label={tt('git.install')}
                      >
                        {busy[entry.id] === 'install' ? (
                          <Loader2 size={12} className="animate-spin" aria-hidden />
                        ) : (
                          <Download size={12} strokeWidth={1.9} aria-hidden />
                        )}
                      </button>
                    </div>
                  </div>
                  <div className="vlm-mcp-endpoint">{entry.description}</div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}
