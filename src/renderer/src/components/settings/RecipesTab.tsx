/**
 * RecipesTab — Settings → Recipes.
 *
 * Card list of user + workspace recipes with add/edit/delete.
 * Edit modal: name / description / tags chips / arguments / steps.
 */

import { useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, X, GripVertical, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import type { Recipe, RecipeArgument, RecipeStep } from '@shared/types';

// ── Helpers ────────────────────────────────────────────────────────────────────

function nanoid(): string {
  return Math.random().toString(36).slice(2, 10);
}

// ── Edit modal ────────────────────────────────────────────────────────────────

interface EditDraft {
  id: string;
  name: string;
  description: string;
  tags: string;   // comma-separated raw string
  arguments: RecipeArgument[];
  steps: RecipeStep[];
}

function blankDraft(): EditDraft {
  return { id: nanoid(), name: '', description: '', tags: '', arguments: [], steps: [{ instruction: '' }] };
}

function recipeToDraft(r: Recipe): EditDraft {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    tags: r.tags.join(', '),
    arguments: r.arguments.map((a) => ({ ...a })),
    steps: r.steps.map((s) => ({ ...s }))
  };
}

interface EditModalProps {
  initial: EditDraft;
  onSave: (draft: EditDraft) => void;
  onCancel: () => void;
}

function EditModal({ initial, onSave, onCancel }: EditModalProps) {
  const [draft, setDraft] = useState<EditDraft>(initial);
  const [stepsOpen, setStepsOpen] = useState(true);
  const [argsOpen, setArgsOpen] = useState(draft.arguments.length > 0);

  const update = (patch: Partial<EditDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const addStep = () =>
    update({ steps: [...draft.steps, { instruction: '' }] });

  const updateStep = (i: number, patch: Partial<RecipeStep>) =>
    update({ steps: draft.steps.map((s, idx) => (idx === i ? { ...s, ...patch } : s)) });

  const removeStep = (i: number) =>
    update({ steps: draft.steps.filter((_, idx) => idx !== i) });

  const addArg = () =>
    update({ arguments: [...draft.arguments, { name: '', description: '' }] });

  const updateArg = (i: number, patch: Partial<RecipeArgument>) =>
    update({ arguments: draft.arguments.map((a, idx) => (idx === i ? { ...a, ...patch } : a)) });

  const removeArg = (i: number) =>
    update({ arguments: draft.arguments.filter((_, idx) => idx !== i) });

  const valid = draft.name.trim() && draft.steps.every((s) => s.instruction.trim());

  return (
    <div
      className="absolute inset-0 z-20 flex items-center justify-center bg-bg-base/80 backdrop-blur-sm"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
    >
      <div className="relative flex max-h-[90vh] w-full max-w-[620px] flex-col overflow-hidden rounded-[12px] border border-border-default bg-bg-elevated shadow-2xl">
        {/* Header */}
        <div className="flex items-center gap-2 border-b border-border-faint px-4 py-3">
          <span className="text-[13px] font-semibold text-text-primary">
            {initial.name ? `Edit recipe — ${initial.name}` : 'New recipe'}
          </span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={onCancel}
            className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-overlay hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="flex flex-col gap-4">
            {/* Name */}
            <label className="flex flex-col gap-1">
              <span className="vlm-mono-caps">Name</span>
              <input
                autoFocus
                type="text"
                value={draft.name}
                onChange={(e) => update({ name: e.target.value })}
                placeholder="e.g. Type-check and fix"
                className="vlm-settings-input"
              />
            </label>

            {/* Description */}
            <label className="flex flex-col gap-1">
              <span className="vlm-mono-caps">Description</span>
              <input
                type="text"
                value={draft.description}
                onChange={(e) => update({ description: e.target.value })}
                placeholder="Short description for the palette"
                className="vlm-settings-input"
              />
            </label>

            {/* Tags */}
            <label className="flex flex-col gap-1">
              <span className="vlm-mono-caps">Tags</span>
              <input
                type="text"
                value={draft.tags}
                onChange={(e) => update({ tags: e.target.value })}
                placeholder="Comma-separated: ci, refactor, deploy"
                className="vlm-settings-input"
              />
            </label>

            {/* Arguments */}
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setArgsOpen((o) => !o)}
                className="flex items-center gap-1 text-[11px] font-medium text-text-secondary hover:text-text-primary"
              >
                {argsOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                Arguments ({draft.arguments.length})
              </button>
              {argsOpen && (
                <div className="flex flex-col gap-2 pl-4">
                  {draft.arguments.map((arg, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <div className="flex flex-1 flex-col gap-1.5">
                        <input
                          type="text"
                          value={arg.name}
                          onChange={(e) => updateArg(i, { name: e.target.value })}
                          placeholder="Argument name (e.g. scope)"
                          className="vlm-settings-input font-mono text-[11px]"
                        />
                        <input
                          type="text"
                          value={arg.description}
                          onChange={(e) => updateArg(i, { description: e.target.value })}
                          placeholder="Description shown to user"
                          className="vlm-settings-input"
                        />
                        <input
                          type="text"
                          value={arg.default ?? ''}
                          onChange={(e) => updateArg(i, { default: e.target.value || undefined })}
                          placeholder="Default value (optional)"
                          className="vlm-settings-input text-[11px] text-text-tertiary"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeArg(i)}
                        aria-label={`Remove argument ${i + 1}`}
                        className="mt-1 grid h-6 w-6 shrink-0 place-items-center rounded text-text-tertiary hover:bg-bg-overlay hover:text-danger"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={addArg}
                    className="flex items-center gap-1 text-[11px] text-text-muted hover:text-text-secondary"
                  >
                    <Plus className="h-3 w-3" />
                    Add argument
                  </button>
                </div>
              )}
            </div>

            {/* Steps */}
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => setStepsOpen((o) => !o)}
                className="flex items-center gap-1 text-[11px] font-medium text-text-secondary hover:text-text-primary"
              >
                {stepsOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                Steps ({draft.steps.length})
              </button>
              {stepsOpen && (
                <div className="flex flex-col gap-3 pl-4">
                  {draft.steps.map((step, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <GripVertical className="mt-2 h-3.5 w-3.5 shrink-0 text-text-muted" />
                      <div className="flex flex-1 flex-col gap-1.5">
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] font-medium text-text-muted">Step {i + 1}</span>
                          <label className="ml-auto flex items-center gap-1 text-[10px] text-text-tertiary">
                            <input
                              type="checkbox"
                              checked={step.pauseAfter ?? false}
                              onChange={(e) => updateStep(i, { pauseAfter: e.target.checked || undefined })}
                              className="h-2.5 w-2.5 accent-text-primary"
                            />
                            pause after
                          </label>
                        </div>
                        <textarea
                          value={step.instruction}
                          onChange={(e) => updateStep(i, { instruction: e.target.value })}
                          placeholder="Agent instruction for this step. Use $argName for placeholders."
                          rows={2}
                          className="vlm-settings-input resize-none text-[12px] leading-relaxed"
                        />
                        <input
                          type="text"
                          value={step.allowedTools?.join(', ') ?? ''}
                          onChange={(e) => {
                            const val = e.target.value.trim();
                            updateStep(i, { allowedTools: val ? val.split(',').map((t) => t.trim()) : undefined });
                          }}
                          placeholder="Allowed tools (comma-separated, empty = all)"
                          className="vlm-settings-input text-[11px] font-mono text-text-tertiary"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeStep(i)}
                        aria-label={`Remove step ${i + 1}`}
                        className="mt-1 grid h-6 w-6 shrink-0 place-items-center rounded text-text-tertiary hover:bg-bg-overlay hover:text-danger"
                        disabled={draft.steps.length === 1}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={addStep}
                    className="flex items-center gap-1 text-[11px] text-text-muted hover:text-text-secondary"
                  >
                    <Plus className="h-3 w-3" />
                    Add step
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-border-faint px-4 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="h-7 rounded-[6px] border border-border-default px-3 text-[11px] text-text-tertiary hover:border-border-strong hover:text-text-secondary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid}
            onClick={() => onSave(draft)}
            className={cn(
              'h-7 rounded-[6px] px-3 text-[11px] font-medium transition-colors',
              valid
                ? 'bg-text-primary text-bg-base hover:bg-text-secondary'
                : 'cursor-not-allowed bg-bg-overlay text-text-muted'
            )}
          >
            Save recipe
          </button>
        </div>
      </div>
    </div>
  );
}

// ── RecipesTab ────────────────────────────────────────────────────────────────

export function RecipesTab() {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [editing, setEditing] = useState<EditDraft | null>(null);
  const [loading, setLoading] = useState(false);

  const load = () => {
    setLoading(true);
    window.api.recipes.list()
      .then(setRecipes)
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const handleSave = async (draft: EditDraft) => {
    const tags = draft.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const recipe: Omit<Recipe, 'createdAt' | 'updatedAt'> = {
      id: draft.id,
      name: draft.name.trim(),
      description: draft.description.trim(),
      source: 'user',
      tags,
      arguments: draft.arguments.filter((a) => a.name.trim()),
      steps: draft.steps.filter((s) => s.instruction.trim())
    };

    await window.api.recipes.save(recipe);
    setEditing(null);
    load();
  };

  const handleDelete = async (id: string) => {
    await window.api.recipes.delete(id);
    load();
  };

  return (
    <div className="relative h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[640px] px-5 py-5">
        <div className="mb-6 flex items-start justify-between">
          <div>
            <h2 className="text-[22px] font-medium tracking-[-0.02em] text-text-primary">Recipes</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
              Multi-step agent workflows. Run from the palette (Cmd+Shift+R) or via <code className="font-mono text-[12px]">apply_recipe</code>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEditing(blankDraft())}
            className="ml-4 flex shrink-0 items-center gap-1.5 rounded-md border border-border-default bg-bg-elevated px-2.5 py-1.5 text-[12px] text-text-secondary hover:border-border-strong hover:text-text-primary"
          >
            <Plus className="h-3 w-3" />
            New Recipe
          </button>
        </div>

        {loading && (
          <div className="text-[11px] text-text-muted">Loading…</div>
        )}

        {!loading && recipes.length === 0 && (
          <div className="rounded-[8px] border border-border-faint bg-bg-surface p-4 text-center text-[11px] text-text-muted">
            No recipes yet. Click "New Recipe" to create your first workflow.
          </div>
        )}

        <div className="vlm-settings-card flex flex-col">
          {recipes.map((recipe) => (
            <div
              key={recipe.id}
              className="vlm-settings-row items-start"
            >
              <div className="min-w-0 flex-1 pr-4">
                <div className="vlm-settings-row-label flex items-center gap-2">
                  {recipe.name}
                  <span className="font-mono text-[10px] font-normal text-text-muted">{recipe.steps.length} step{recipe.steps.length !== 1 ? 's' : ''}</span>
                  {recipe.source === 'workspace' && (
                    <span className="rounded bg-bg-overlay px-1 py-px font-mono text-[9px] text-text-tertiary">workspace</span>
                  )}
                </div>
                {recipe.description && (
                  <div className="vlm-settings-row-desc">{recipe.description}</div>
                )}
                {recipe.tags.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {recipe.tags.map((tag) => (
                      <span key={tag} className="rounded bg-bg-overlay px-1 py-px font-mono text-[9px] text-text-tertiary">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditing(recipeToDraft(recipe))}
                  className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-overlay hover:text-text-primary"
                  title="Edit recipe"
                  aria-label={`Edit recipe: ${recipe.name}`}
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => { void handleDelete(recipe.id); }}
                  className="grid h-6 w-6 place-items-center rounded text-text-tertiary hover:bg-bg-overlay hover:text-danger"
                  title="Delete recipe"
                  aria-label={`Delete recipe: ${recipe.name}`}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {editing && (
        <EditModal
          initial={editing}
          onSave={(d) => { void handleSave(d); }}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}
