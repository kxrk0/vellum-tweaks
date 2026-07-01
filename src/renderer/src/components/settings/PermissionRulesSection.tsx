import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Pencil, Shield, X, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import { confirm } from '@/components/ConfirmDialog';
import type { PermissionRule, PermissionRuleSet } from '@shared/types';

/**
 * Curated safety presets — one-click "deny the obviously dangerous" rules.
 * Each preset bundles 1+ patterns the user almost never wants the agent
 * to run unsupervised. Applied as DENY rules in the current scope (global
 * or workspace) and de-duplicated against existing patterns.
 */
const SAFETY_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  description: string;
  patterns: string[];
}> = [
  {
    id: 'destructive-shell',
    label: 'Block destructive shell commands',
    description: 'Deny rm -rf, dd, mkfs, format, shutdown — anything that nukes data or the host.',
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
    label: 'Block force-push to remote',
    description: 'Deny git push --force and git push -f. Recover-from is harder than ask-first.',
    patterns: [
      'Bash(git:push --force*)',
      'Bash(git:push -f*)',
    ],
  },
  {
    id: 'env-secrets',
    label: 'Block reads/writes of .env files',
    description: 'Deny Edit and Read for .env, .env.local, .env.production — keep secrets out of the model context.',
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

function EffectPill({ effect }: { effect: PermissionRule['effect'] }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] tracking-wide',
        effect === 'allow'
          ? 'border-text-primary text-text-primary'
          : 'border-text-tertiary text-text-tertiary line-through'
      )}
    >
      {effect}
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
          aria-label="Edit rule"
        >
          <Pencil className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onDelete(rule)}
          className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-surface hover:text-text-primary"
          aria-label="Delete rule"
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
        placeholder="Bash(git:*)  /  Read(./src/**)  /  WebFetch(api.openai.com/*)"
        className="min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-text-primary outline-none placeholder:text-text-muted"
      />
      <select
        value={effect}
        onChange={(e) => setEffect(e.target.value as PermissionRule['effect'])}
        className="rounded border border-border-faint bg-bg-surface px-2 py-0.5 text-[11.5px] text-text-secondary outline-none"
      >
        {EFFECT_OPTIONS.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      <button
        type="submit"
        className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-surface hover:text-text-primary"
        aria-label="Save rule"
      >
        <Check className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-surface hover:text-text-primary"
        aria-label="Cancel"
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
        Open a workspace to define workspace-scoped rules.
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
        <p className="py-3 text-center text-[12px] text-text-muted">No rules. Add one below.</p>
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
          Add rule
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
      title: `Remove all ${count} ${scope} permission rule${count === 1 ? '' : 's'}?`,
      body: `The ${scope} ruleset will be wiped. Tools fall back to the active permission mode's default behaviour until you add new rules.`,
      confirmLabel: 'Remove all',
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
        Clear all
      </button>
    </div>
  );
}

/* ── Root section ────────────────────────────────────────────── */

export function PermissionRulesSection() {
  const [activeTab, setActiveTab] = useState<TabId>('global');
  const [ruleSet, setRuleSet] = useState<PermissionRuleSet>({ global: [], workspace: [] });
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

  const tabs: { id: TabId; label: string }[] = [
    { id: 'global', label: 'Global' },
    { id: 'workspace', label: 'Workspace' },
  ];

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[800px]">
        <div className="mb-6">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">Permission Rules</h2>
            {saving && (
              <span className="text-[11px] text-text-muted">Saving…</span>
            )}
          </div>
          <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
            Override the active permission mode on a per-tool basis. Workspace rules take
            precedence over global rules; deny beats allow within the same scope.
          </p>
          <p className="mt-3 font-mono text-[11px] text-text-muted">
            Examples: <span className="text-text-secondary">Bash(git:*)</span>
            {'  '}
            <span className="text-text-secondary">Read(./src/**)</span>
            {'  '}
            <span className="text-text-secondary">WebFetch(api.openai.com/*)</span>
            {'  '}
            <span className="text-text-secondary">Edit(.env)</span>
          </p>
        </div>

        {/* Scope tabs */}
        <div className="mb-4 flex gap-0.5 rounded-md border border-border-faint bg-bg-elevated p-0.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={cn(
                'flex-1 rounded px-3 py-1 text-[12px] transition-colors',
                activeTab === t.id
                  ? 'bg-bg-surface text-text-primary shadow-sm'
                  : 'text-text-tertiary hover:text-text-secondary'
              )}
            >
              {t.label}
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
            <h3 className="vlm-mono-caps !text-text-tertiary">Safety Presets</h3>
            <div className="h-px flex-1 bg-border-faint" />
          </div>
          <p className="mb-3 text-[12px] leading-relaxed text-text-tertiary">
            Apply curated deny lists to the {activeTab} scope. Existing matching rules
            are kept — only new patterns are appended.
          </p>
          <div className="flex flex-col gap-2">
            {SAFETY_PRESETS.map((preset) => {
              const current = activeTab === 'global' ? ruleSet.global : ruleSet.workspace;
              const existingPatterns = new Set(current.map((r) => r.pattern));
              const newCount = preset.patterns.filter((p) => !existingPatterns.has(p)).length;
              const allApplied = newCount === 0;
              const applyPreset = async (): Promise<void> => {
                if (activeTab === 'workspace' && !workspaceRoot) {
                  toast.error('Open a workspace first.');
                  return;
                }
                const base = current.map(({ pattern, effect }) => ({ pattern, effect }));
                const additions = preset.patterns
                  .filter((p) => !existingPatterns.has(p))
                  .map((p) => ({ pattern: p, effect: 'deny' as const }));
                const next = [...base, ...additions];
                if (activeTab === 'global') await saveGlobal(next);
                else await saveWorkspace(next);
                toast.success(`Added ${additions.length} deny rule${additions.length === 1 ? '' : 's'}.`);
              };
              return (
                <div
                  key={preset.id}
                  className="flex items-start gap-3 rounded-md border border-border-faint bg-bg-elevated px-3 py-2.5"
                >
                  <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-text-tertiary" />
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-[12.5px] font-medium text-text-primary">
                      {preset.label}
                    </div>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-text-tertiary">
                      {preset.description}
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
                    {allApplied ? 'Applied' : `Apply +${newCount}`}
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
