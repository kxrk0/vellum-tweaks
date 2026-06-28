import { useEffect } from 'react';
import { Lock, RefreshCw, Shield, ShieldOff } from 'lucide-react';
import { useOrgPolicy } from '@/stores/orgPolicy';
import { SettingsSection } from './SettingsSection';
import { cn } from '@/lib/cn';

// ── Helpers ───────────────────────────────────────────────────────────────────

function Badge({ children, variant }: { children: React.ReactNode; variant: 'system' | 'user' | 'none' }) {
  const styles: Record<typeof variant, string> = {
    system: 'bg-[rgba(255,255,255,0.06)] text-text-primary border-border-strong',
    user:   'bg-[rgba(255,255,255,0.04)] text-text-secondary border-border-default',
    none:   'bg-bg-elevated text-text-muted border-border-faint',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.14em] border',
        styles[variant]
      )}
    >
      {children}
    </span>
  );
}

function FieldRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 py-1.5">
      <span className="w-[160px] shrink-0 font-mono text-[10.5px] text-text-muted">{label}</span>
      <span className="text-[12px] text-text-secondary">{value}</span>
    </div>
  );
}

function LockRow({ field, reason, contact }: { field: string; reason: string; contact?: string }) {
  return (
    <div className="flex items-start gap-2.5 rounded-md border border-border-faint bg-bg-elevated px-3 py-2.5">
      <Lock className="mt-0.5 h-3 w-3 shrink-0 text-text-muted" />
      <div className="min-w-0">
        <div className="font-mono text-[10.5px] text-text-tertiary">{field}</div>
        <div className="mt-0.5 text-[11.5px] leading-relaxed text-text-secondary">{reason}</div>
        {contact && (
          <div className="mt-1 text-[11px] text-text-muted">
            Contact:{' '}
            <a
              href={contact.includes('@') ? `mailto:${contact}` : contact}
              target="_blank"
              rel="noreferrer"
              className="text-text-tertiary underline underline-offset-2 hover:text-text-secondary"
            >
              {contact}
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Section ───────────────────────────────────────────────────────────────────

export function OrgPolicySection() {
  const resolved = useOrgPolicy((s) => s.policy);
  const hydrated = useOrgPolicy((s) => s.hydrated);
  const init = useOrgPolicy((s) => s.init);
  const reload = useOrgPolicy((s) => s.reload);

  useEffect(() => {
    let off: (() => void) | undefined;
    init().then((fn) => { off = fn; }).catch(() => {});
    return () => { off?.(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { policy, source, locks } = resolved;

  return (
    <SettingsSection
      title="Org Policy"
      description="Enterprise-managed settings deployed by your IT or security team."
    >
      <div className="space-y-6">

        {/* Source badge row */}
        <div className="flex items-center gap-2.5">
          {source === 'none' ? (
            <ShieldOff className="h-4 w-4 text-text-muted" />
          ) : (
            <Shield className="h-4 w-4 text-text-primary" />
          )}
          <span className="text-[13px] font-medium text-text-primary">
            {policy?.orgName ?? (source === 'none' ? 'No policy' : 'Org Policy')}
          </span>
          <Badge variant={source}>{`SOURCE: ${source.toUpperCase()}`}</Badge>
          {hydrated && (
            <button
              type="button"
              onClick={() => void reload()}
              className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-md border border-border-faint px-2.5 text-[11px] text-text-tertiary transition-colors hover:border-border hover:text-text-secondary"
            >
              <RefreshCw className="h-3 w-3" />
              Reload
            </button>
          )}
        </div>

        {/* No policy state */}
        {source === 'none' && (
          <div className="space-y-4">
            <p className="text-[12px] leading-relaxed text-text-tertiary">
              No org policy detected. Vellum is operating in personal mode. Admins can deploy a policy
              file to one of the paths below to enforce settings for this machine.
            </p>
            <PolicyPathsExpander />
          </div>
        )}

        {/* Active policy details */}
        {policy && (
          <>
            <div className="vlm-surface-card divide-y divide-border-faint px-3 py-1">
              {policy.contact && (
                <FieldRow
                  label="Contact"
                  value={
                    <a
                      href={policy.contact.includes('@') ? `mailto:${policy.contact}` : policy.contact}
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-2 hover:text-text-primary"
                    >
                      {policy.contact}
                    </a>
                  }
                />
              )}
              {policy.forcePermissionMode && (
                <FieldRow label="Forced mode" value={policy.forcePermissionMode} />
              )}
              {policy.forceLocalOnly && (
                <FieldRow label="Local-only" value="enforced" />
              )}
              {policy.forceRedactSecrets && (
                <FieldRow label="Redact secrets" value="enforced" />
              )}
              {policy.allowedProviders && policy.allowedProviders.length > 0 && (
                <FieldRow label="Allowed providers" value={policy.allowedProviders.join(', ')} />
              )}
              {policy.allowedModels && policy.allowedModels.length > 0 && (
                <FieldRow label="Allowed models" value={policy.allowedModels.join(', ')} />
              )}
              {policy.disabledTools && policy.disabledTools.length > 0 && (
                <FieldRow label="Disabled tools" value={policy.disabledTools.join(', ')} />
              )}
              {policy.disabledMcpServers && policy.disabledMcpServers.length > 0 && (
                <FieldRow label="Disabled MCP" value={policy.disabledMcpServers.join(', ')} />
              )}
              {policy.disablePluginInstall && (
                <FieldRow label="Plugin install" value="disabled" />
              )}
              {policy.disableTelemetry && (
                <FieldRow label="Telemetry" value="disabled" />
              )}
            </div>

            {/* Locks */}
            {locks.length > 0 && (
              <div>
                <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-text-tertiary">
                  Active locks
                </div>
                <div className="space-y-1.5">
                  {locks.map((lock) => (
                    <LockRow key={lock.field} {...lock} />
                  ))}
                </div>
              </div>
            )}

            <PolicyPathsExpander />
          </>
        )}
      </div>
    </SettingsSection>
  );
}

// ── PolicyPathsExpander ───────────────────────────────────────────────────────

function getPolicyPaths(): { system: string; user: string } {
  const ua = navigator.userAgent;
  const isWin = ua.includes('Windows');
  const isMac = ua.includes('Mac');

  if (isWin) {
    return {
      system: String.raw`C:\ProgramData\Vellum\vellum-org-policy.json`,
      user: '%APPDATA%\\Vellum\\vellum-org-policy.json',
    };
  }
  if (isMac) {
    return {
      system: '/Library/Application Support/Vellum/vellum-org-policy.json',
      user: '~/Library/Application Support/Vellum/vellum-org-policy.json',
    };
  }
  return {
    system: '/etc/vellum/vellum-org-policy.json',
    user: '~/.config/Vellum/vellum-org-policy.json',
  };
}

function PolicyPathsExpander() {
  const { system, user } = getPolicyPaths();

  return (
    <div>
      <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-text-tertiary">
        Policy file paths
      </div>
      <div className="vlm-surface-card divide-y divide-border-faint px-3 py-1">
        <FieldRow
          label="System (wins)"
          value={<code className="font-mono text-[11px] text-text-secondary">{system}</code>}
        />
        <FieldRow
          label="User (if allowed)"
          value={<code className="font-mono text-[11px] text-text-secondary">{user}</code>}
        />
      </div>
    </div>
  );
}
