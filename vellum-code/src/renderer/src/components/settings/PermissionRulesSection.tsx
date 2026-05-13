import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Pencil, X, Check } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { PermissionRule, PermissionRuleSet } from '@shared/types';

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
      <div className="w-full max-w-[640px]">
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
          <TabPanel
            scope="global"
            rules={ruleSet.global}
            hasWorkspace={!!workspaceRoot}
            onSave={saveGlobal}
          />
        )}
        {activeTab === 'workspace' && (
          <TabPanel
            scope="workspace"
            rules={ruleSet.workspace}
            hasWorkspace={!!workspaceRoot}
            onSave={saveWorkspace}
          />
        )}
      </div>
    </div>
  );
}
