import { useCallback, useEffect, useState } from 'react';
import { Select } from '@/components/Select';
import { Plus, Trash2, Pencil, Shield, X, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import { confirm } from '@/components/ConfirmDialog';
import type { PermissionRule, PermissionRuleSet } from '@shared/types';
import { t, type TranslationKey } from '@/i18n';

/**
 * Curated safety presets — one-click "deny the obviously dangerous" rules.
 * Each preset bundles 1+ patterns the user almost never wants the agent
 * to run unsupervised. Applied as DENY rules in the current scope (global
 * or workspace) and de-duplicated against existing patterns.
 */
const SAFETY_PRESETS: ReadonlyArray<{
  id: string;
  labelKey: TranslationKey;
  descKey: TranslationKey;
  patterns: string[];
}> = [
  {
    id: 'destructive-shell',
    labelKey: 'permtab.presetShellLabel',
    descKey: 'permtab.presetShellDesc',
    patterns: [
      'Bash(rm:-rf*)',
      'Bash(rm:--recursive --force*)',
      'Bash(dd:*)',
      'Bash(mkfs*)',
      'Bash(format:*)',
      'Bash(shutdown:*)',
      'Bash(reboot:*)',
    ],
  },
  {
    id: 'force-push',
    labelKey: 'permtab.presetForceLabel',
    descKey: 'permtab.presetForceDesc',
    patterns: [
      'Bash(git:push --force*)',
      'Bash(git:push -f*)',
    ],
  },
  {
    id: 'env-secrets',
    labelKey: 'permtab.presetEnvLabel',
    descKey: 'permtab.presetEnvDesc',
    patterns: [
      'Edit(.env)',
      'Edit(.env.*)',
      'Read(.env)',
      'Read(.env.*)',
    ],
  },
];

/* ── helpers ─────────────────────────────────────────────────── */

const EFFECT_OPTIONS: PermissionRule['effect'][] = ['allow', 'deny'];

function emptyDraft(): Omit<PermissionRule, 'source'> {
  return { pattern: '', effect: 'allow' };
}

/* ── Effect pill ─────────────────────────────────────────────── */

const EFFECT_KEY: Record<PermissionRule['effect'], TranslationKey> = {
  allow: 'permtab.effect.allow',
  deny: 'permtab.effect.deny',
};

/**
 * A deny is a protection, so it wears the danger ink rather than a strike
 * through the word, which read as a rule that had been deleted (bench shot
 * 2026-10-04).
 */
function EffectPill({ effect }: { effect: PermissionRule['effect'] }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] tracking-wide',
        effect === 'allow'
          ? 'border-text-primary text-text-primary'
          : 'border-[var(--danger)] text-[var(--danger)]'
      )}
    >
      {t(EFFECT_KEY[effect])}
    </span>
  );
}

/* ── Single rule row ─────────────────────────────────────────── */

interface RuleRowProps {
  rule: PermissionRule;
  onEdit: (rule: PermissionRule) => void;
  onDelete: (rule: PermissionRule) => void;
}

function RuleRow({ rule, onEdit, onDelete }: RuleRowProps) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-border-faint bg-bg-elevated px-3 py-2">
      <code className="flex-1 truncate font-mono text-[11.5px] text-text-primary">
        {rule.pattern}
      </code>
      <EffectPill effect={rule.effect} />
      <div className="flex gap-1">
        <button
          type="button"
          onClick={() => onEdit(rule)}
          className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-surface hover:text-text-primary"
          aria-label={t('permtab.editRule')}
        >
          <Pencil className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onDelete(rule)}
          className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-surface hover:text-text-primary"
          aria-label={t('permtab.deleteRule')}
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

/* ── Add/edit form ───────────────────────────────────────────── */

interface RuleFormProps {
  initial: Omit<PermissionRule, 'source'>;
  onSave: (rule: Omit<PermissionRule, 'source'>) => void;
  onCancel: () => void;
}

function RuleForm({ initial, onSave, onCancel }: RuleFormProps) {
  const [pattern, setPattern] = useState(initial.pattern);
  const [effect, setEffect] = useState<PermissionRule['effect']>(initial.effect);

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = pattern.trim();
      if (!trimmed) return;
      onSave({ pattern: trimmed, effect });
    },
    [pattern, effect, onSave]
  );

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-2 flex items-center gap-2 rounded-md border border-border-strong bg-bg-elevated px-3 py-2"
    >
      <input
        autoFocus
        type="text"
        value={pattern}
        onChange={(e) => setPattern(e.target.value)}
        placeholder={t('permtab.patternPlaceholder')}
        className="min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-text-primary outline-none placeholder:text-text-muted"
      />
      <Select
        value={effect}
        onChange={(v) => setEffect(v as PermissionRule['effect'])}
        options={EFFECT_OPTIONS.map((o) => ({ value: o, label: t(EFFECT_KEY[o]) }))}
        menuWidth={140}
      />
      <button
        type="submit"
        className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-surface hover:text-text-primary"
        aria-label={t('permtab.saveRule')}
      >
        <Check className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-surface hover:text-text-primary"
        aria-label={t('common.cancel')}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </form>
  );
}

/* ── Tab panel ───────────────────────────────────────────────── */

type TabId = 'global' | 'workspace';

interface TabPanelProps {
  scope: TabId;
  rules: PermissionRule[];
  hasWorkspace: boolean;
  onSave: (rules: Array<Omit<PermissionRule, 'source'>>) => Promise<void>;
}

function TabPanel({ scope, rules, hasWorkspace, onSave }: TabPanelProps) {
  const [adding, setAdding] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  if (scope === 'workspace' && !hasWorkspace) {
    return (
      <p className="py-4 text-center text-[12px] text-text-tertiary">
        {t('permtab.openWorkspace')}
      </p>
    );
  }

  const handleAdd = async (draft: Omit<PermissionRule, 'source'>) => {
    await onSave([...rules.map(({ pattern, effect }) => ({ pattern, effect })), draft]);
    setAdding(false);
  };

  const handleEdit = async (index: number, draft: Omit<PermissionRule, 'source'>) => {
    const next = rules.map(({ pattern, effect }) => ({ pattern, effect }));
    next[index] = draft;
    await onSave(next);
    setEditingIndex(null);
  };

  const handleDelete = async (index: number) => {
    const next = rules
      .filter((_, i) => i !== index)
      .map(({ pattern, effect }) => ({ pattern, effect }));
    await onSave(next);
  };

  return (
    <div className="flex flex-col gap-1.5">
      {rules.length === 0 && !adding && (
        <p className="py-3 text-center text-[12px] text-text-muted">{t('permtab.noRules')}</p>
      )}

      {rules.map((rule, i) =>
        editingIndex === i ? (
          <RuleForm
            key={i}
            initial={{ pattern: rule.pattern, effect: rule.effect }}
            onSave={(d) => void handleEdit(i, d)}
            onCancel={() => setEditingIndex(null)}
          />
        ) : (
          <RuleRow
            key={i}
            rule={rule}
            onEdit={() => setEditingIndex(i)}
            onDelete={() => void handleDelete(i)}
          />
        )
      )}

      {adding ? (
        <RuleForm
          initial={emptyDraft()}
          onSave={(d) => void handleAdd(d)}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="mt-1 flex items-center gap-1.5 self-start rounded px-2 py-1 text-[12px] text-text-tertiary hover:bg-bg-elevated hover:text-text-secondary"
        >
          <Plus className="h-3 w-3" />
          {t('permtab.addRule')}
        </button>
      )}
    </div>
  );
}

/* ── Clear-all button ─────────────────────────────────────────── */

function ClearAllButton({ count, scope, onClear }: {
  count: number;
  scope: 'global' | 'workspace';
  onClear: () => void;
}) {
  const handle = async (): Promise<void> => {
    const ok = await confirm({
      title: t('permtab.clearConfirmTitle', { count, scope }),
      body: t('permtab.clearConfirmBody', { scope }),
      confirmLabel: t('permtab.removeAll'),
      danger: true,
    });
    if (ok) onClear();
  };
  return (
    <div className="mt-3 flex justify-end">
      <button
        type="button"
        onClick={() => void handle()}
        className="vlm-focus-ring vlm-press inline-flex items-center gap-1.5 rounded-md border border-border-faint px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.08em] text-text-tertiary transition-colors hover:border-[rgba(238,0,0,0.35)] hover:text-danger"
      >
        <Trash2 className="h-3 w-3" />
        {t('permtab.clearAll')}
      </button>
    </div>
  );
}

/* ── Root section ────────────────────────────────────────────── */

export function PermissionRulesSection() {
  const [activeTab, setActiveTab] = useState<TabId>('global');
  const [ruleSet, setRuleSet] = useState<PermissionRuleSet>({
    global: [],
    workspace: [],
    health: { global: { failure: null, skipped: 0 }, workspace: { failure: null, skipped: 0 } },
  });
  const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void window.api.workspace.getCurrent().then(setWorkspaceRoot);
    void window.api.permissionRules.getAll().then(setRuleSet);
    const unsub = window.api.permissionRules.onChanged(setRuleSet);
    return unsub;
  }, []);

  const saveGlobal = useCallback(
    async (rules: Array<Omit<PermissionRule, 'source'>>) => {
      setSaving(true);
      try {
        await window.api.permissionRules.saveGlobal(rules);
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const saveWorkspace = useCallback(
    async (rules: Array<Omit<PermissionRule, 'source'>>) => {
      setSaving(true);
      try {
        await window.api.permissionRules.saveWorkspace(rules);
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const tabs: { id: TabId; labelKey: TranslationKey }[] = [
    { id: 'global', labelKey: 'permtab.global' },
    { id: 'workspace', labelKey: 'permtab.workspace' },
  ];

  return (
    <div className="w-full">
      <div className="w-full">
        <div className="mb-6">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[17px] font-medium tracking-[-0.015em] text-text-primary">{t('permtab.title')}</h2>
            {saving && (
              <span className="text-[11px] text-text-muted">{t('onbf.saving')}</span>
            )}
          </div>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            {t('permtab.desc')}
          </p>
          <p className="mt-3 font-mono text-[11px] text-text-muted">
            {t('permtab.examples')} <span className="text-text-secondary">Bash(git:*)</span>
            {'  '}
            <span className="text-text-secondary">Read(./src/**)</span>
            {'  '}
            <span className="text-text-secondary">WebFetch(api.openai.com/*)</span>
            {'  '}
            <span className="text-text-secondary">Edit(.env)</span>
          </p>
        </div>

        {/*
          Whether this tier was actually read. An unreadable file used to look
          exactly like a machine with no rules configured — and the rules in it
          are DENIES, so the silence ran the calls they existed to stop.
        */}
        {(() => {
          const h = ruleSet.health[activeTab];
          if (!h.failure && h.skipped === 0) return null;
          return (
            <div className="mb-4 rounded-md border border-warning/40 bg-warning/5 px-3 py-2">
              {h.failure && (
                <p className="text-[12px] leading-relaxed text-warning">
                  {t('permtab.unreadable', { reason: h.failure })}
                </p>
              )}
              {h.skipped > 0 && (
                <p className="text-[12px] leading-relaxed text-text-secondary">
                  {t('permtab.skipped', { n: h.skipped })}
                </p>
              )}
            </div>
          );
        })()}

        {/* Scope tabs */}
        <div className="mb-4 flex gap-0.5 rounded-md border border-border-faint bg-bg-elevated p-0.5">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'flex-1 rounded px-3 py-1 text-[12px] transition-colors',
                activeTab === tab.id
                  ? 'bg-bg-surface text-text-primary shadow-sm'
                  : 'text-text-tertiary hover:text-text-secondary'
              )}
            >
              {t(tab.labelKey)}
            </button>
          ))}
        </div>

        {activeTab === 'global' && (
          <>
            <TabPanel
              scope="global"
              rules={ruleSet.global}
              hasWorkspace={!!workspaceRoot}
              onSave={saveGlobal}
            />
            {ruleSet.global.length > 0 && (
              <ClearAllButton
                count={ruleSet.global.length}
                scope="global"
                onClear={() => void saveGlobal([])}
              />
            )}
          </>
        )}
        {activeTab === 'workspace' && (
          <>
            <TabPanel
              scope="workspace"
              rules={ruleSet.workspace}
              hasWorkspace={!!workspaceRoot}
              onSave={saveWorkspace}
            />
            {ruleSet.workspace.length > 0 && (
              <ClearAllButton
                count={ruleSet.workspace.length}
                scope="workspace"
                onClear={() => void saveWorkspace([])}
              />
            )}
          </>
        )}

        {/* Safety presets — one-click bundles for common deny lists. */}
        <div className="mt-8">
          <div className="mb-3 flex items-baseline gap-3">
            <h3 className="vlm-mono-caps !text-text-tertiary">{t('permtab.safetyPresets')}</h3>
            <div className="h-px flex-1 bg-border-faint" />
          </div>
          <p className="mb-3 text-[12px] leading-relaxed text-text-tertiary">
            {t('permtab.presetsDesc', { scope: t(activeTab === 'global' ? 'permtab.global' : 'permtab.workspace') })}
          </p>
          <div className="flex flex-col gap-2">
            {SAFETY_PRESETS.map((preset) => {
              const current = activeTab === 'global' ? ruleSet.global : ruleSet.workspace;
              const existingPatterns = new Set(current.map((r) => r.pattern));
              const newCount = preset.patterns.filter((p) => !existingPatterns.has(p)).length;
              const allApplied = newCount === 0;
              const applyPreset = async (): Promise<void> => {
                if (activeTab === 'workspace' && !workspaceRoot) {
                  toast.error(t('permtab.openWorkspaceFirst'));
                  return;
                }
                const base = current.map(({ pattern, effect }) => ({ pattern, effect }));
                const additions = preset.patterns
                  .filter((p) => !existingPatterns.has(p))
                  .map((p) => ({ pattern: p, effect: 'deny' as const }));
                const next = [...base, ...additions];
                if (activeTab === 'global') await saveGlobal(next);
                else await saveWorkspace(next);
                toast.success(t('permtab.addedDeny', { count: additions.length }));
              };
              return (
                <div
                  key={preset.id}
                  className="flex items-start gap-3 rounded-md border border-border-faint bg-bg-elevated px-3 py-2.5"
                >
                  <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-tertiary" />
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-[12.5px] font-medium text-text-primary">
                      {t(preset.labelKey)}
                    </div>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-text-tertiary">
                      {t(preset.descKey)}
                    </p>
                    <code className="mt-1 block truncate font-mono text-[10.5px] text-text-muted">
                      {preset.patterns.join('  ')}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => void applyPreset()}
                    disabled={allApplied}
                    className={cn(
                      'shrink-0 rounded-md border px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-[0.08em] transition-colors',
                      allApplied
                        ? 'border-border-faint text-text-muted'
                        : 'border-border-faint text-text-tertiary hover:border-border hover:text-text-primary'
                    )}
                  >
                    {allApplied ? t('permtab.applied') : t('permtab.applyN', { count: newCount })}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
