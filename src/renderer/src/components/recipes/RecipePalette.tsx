/**
 * RecipePalette — Cmd+Shift+R overlay.
 *
 * Lists all recipes with fuzzy search over name / description / tags.
 * Selecting a recipe that has arguments opens an inline arg-form modal;
 * recipes without arguments execute immediately via the agent.
 */

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { fuzzyScore } from '@/lib/commands';
import { host } from '@/lib/host';
import type { Recipe } from '@shared/types';
import { t } from '@/i18n';

// ── Args modal ────────────────────────────────────────────────────────────────

interface ArgsModalProps {
  recipe: Recipe;
  onSubmit: (args: Record<string, string>) => void;
  onCancel: () => void;
}

function ArgsModal({ recipe, onSubmit, onCancel }: ArgsModalProps) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const arg of recipe.arguments) {
      init[arg.name] = arg.default ?? '';
    }
    return init;
  });

  const firstRef = useRef<HTMLInputElement>(null);
  useEffect(() => { requestAnimationFrame(() => firstRef.current?.focus()); }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(values);
  };

  return (
    <div
      className="vlm-cmdk-overlay"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}
      aria-modal="true"
      role="dialog"
      aria-label={t('recipepal.argsFor', { name: recipe.name })}
    >
      <div className="vlm-surface-card w-full max-w-[480px] bg-bg-elevated p-5 shadow-[var(--shadow-pop)]">
        <div className="mb-4">
          <div className="text-[13px] font-semibold text-text-primary">{recipe.name}</div>
          {recipe.description && (
            <div className="mt-0.5 text-[11px] text-text-tertiary">{recipe.description}</div>
          )}
        </div>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          {recipe.arguments.map((arg, i) => (
            <label key={arg.name} className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-text-secondary">
                {arg.name}
                {arg.description && (
                  <span className="ml-1.5 font-normal text-text-muted">— {arg.description}</span>
                )}
              </span>
              <input
                ref={i === 0 ? firstRef : undefined}
                type="text"
                value={values[arg.name] ?? ''}
                onChange={(e) =>
                  setValues((prev) => ({ ...prev, [arg.name]: e.target.value }))
                }
                placeholder={arg.default ?? ''}
                className="vlm-input h-8 rounded-[9px] border border-border-faint bg-bg-surface px-2.5 text-[12px] text-text-primary transition-colors duration-200 ease-[var(--ease-out-soft)] placeholder:text-text-muted focus:border-border-strong focus:outline-none"
              />
            </label>
          ))}
          <div className="mt-1 flex justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="h-7 rounded-[9px] border border-border-faint px-3 text-[11px] text-text-tertiary transition-colors duration-200 ease-[var(--ease-out-soft)] hover:border-border-strong hover:text-text-secondary"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="h-7 rounded-[9px] bg-text-primary px-3 text-[11px] font-medium text-bg-base transition-colors duration-200 ease-[var(--ease-out-soft)] hover:bg-text-secondary"
            >
              {t('recipepal.runRecipe')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Preview ────────────────────────────────────────────────────────────────
//
// Inline preview that appears beneath the active row. Shows the step list
// (when present) and a 6-line peek at the source body so the user knows
// what they're about to fire off without leaving the palette.

const PREVIEW_LINE_CAP = 6;

function RecipePreview({ recipe }: { recipe: Recipe }) {
  const source = (recipe.source ?? '').trim();
  const sourceLines = source.split(/\r?\n/);
  const previewLines = sourceLines.slice(0, PREVIEW_LINE_CAP);
  const truncated = sourceLines.length > PREVIEW_LINE_CAP;

  return (
    <div className="border-t border-border-faint bg-bg-base/40 px-3 py-2">
      {recipe.steps.length > 0 && (
        <ol className="mb-1.5 list-decimal pl-4 font-mono text-[10.5px] leading-relaxed text-text-tertiary">
          {recipe.steps.slice(0, 6).map((step, i) => (
            <li key={i} className="truncate">{stepLabel(step)}</li>
          ))}
          {recipe.steps.length > 6 && (
            <li className="text-text-muted">{t('recipepal.moreSteps', { count: recipe.steps.length - 6 })}</li>
          )}
        </ol>
      )}
      {previewLines.length > 0 && (
        <pre className="overflow-hidden whitespace-pre-wrap font-mono text-[10.5px] leading-snug text-text-muted">
          {previewLines.join('\n')}
          {truncated && '\n…'}
        </pre>
      )}
    </div>
  );
}

function stepLabel(step: Recipe['steps'][number]): string {
  if (typeof step === 'string') return step;
  if (step && typeof step === 'object') {
    const obj = step as unknown as Record<string, unknown>;
    const name = (obj['tool'] ?? obj['name'] ?? obj['type']) as string | undefined;
    return name ? String(name) : JSON.stringify(step).slice(0, 80);
  }
  return String(step);
}

// ── Palette ───────────────────────────────────────────────────────────────────

interface Props {
  open: boolean;
  onClose: () => void;
}

export function RecipePalette({ open, onClose }: Props) {
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [argsFor, setArgsFor] = useState<Recipe | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    window.api.recipes.list().then(setRecipes).catch(() => {});
    setQuery('');
    setActiveIndex(0);
    setArgsFor(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const filtered = useMemo(() => {
    if (!query.trim()) return recipes;
    return recipes
      .map((r) => {
        const targets = [r.name, r.description, ...r.tags].join(' ');
        const score = fuzzyScore(query, targets);
        return { r, score };
      })
      .filter((x) => x.score !== null)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .map((x) => x.r);
  }, [query, recipes]);

  useEffect(() => { setActiveIndex(0); }, [query]);

  // Clamp activeIndex if the filtered list shrinks beneath it. Otherwise
  // keyboard nav would land on a dead row until the next /query reset.
  useEffect(() => {
    if (activeIndex >= filtered.length && filtered.length > 0) {
      setActiveIndex(0);
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>('[data-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const runRecipe = useCallback((recipe: Recipe, args: Record<string, string> = {}) => {
    onClose();
    // Delegate to agent via apply_recipe tool — inject as user message.
    const instruction = `[apply_recipe] id="${recipe.id}"` +
      (Object.keys(args).length > 0 ? ` args=${JSON.stringify(args)}` : '');
    host.send({ type: 'send-message', text: instruction });
    // Also surface friendly text in the timeline.
    void window.api.chat.sendMessage(instruction);
  }, [onClose]);

  const selectRecipe = useCallback((recipe: Recipe) => {
    if (recipe.arguments.length > 0) {
      setArgsFor(recipe);
    } else {
      runRecipe(recipe);
    }
  }, [runRecipe]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex((i) => (i + 1) % Math.max(1, filtered.length));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActiveIndex((i) => (i - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
        break;
      case 'Enter': {
        e.preventDefault();
        const r = filtered[activeIndex];
        if (r) selectRecipe(r);
        break;
      }
      case 'Escape':
        e.preventDefault();
        onClose();
        break;
    }
  }, [filtered, activeIndex, selectRecipe, onClose]);

  if (!open) return null;

  if (argsFor) {
    return (
      <ArgsModal
        recipe={argsFor}
        onSubmit={(args) => { setArgsFor(null); runRecipe(argsFor, args); }}
        onCancel={() => setArgsFor(null)}
      />
    );
  }

  return (
    <div
      className="vlm-cmdk-overlay vlm-recipe-palette"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      aria-modal="true"
      role="dialog"
      aria-label={t('recipepal.title')}
    >
      <div className="vlm-cmdk-card vlm-surface-card">
        {/* Input */}
        <div className="vlm-cmdk-input-wrap">
          <svg
            aria-hidden
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            className="vlm-cmdk-search-icon"
          >
            <circle cx="6.5" cy="6.5" r="4.5" stroke="currentColor" strokeWidth="1.4" />
            <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="vlm-cmdk-input"
            placeholder={t('recipepal.searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={handleKeyDown}
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="vlm-cmdk-clear-btn"
              onClick={() => { setQuery(''); inputRef.current?.focus(); }}
              aria-label={t('recipepal.clearSearch')}
            >×</button>
          )}
        </div>

        {/* List */}
        <div ref={listRef} role="listbox" aria-label={t('recipepal.recipes')} className="vlm-cmdk-list">
          {filtered.length === 0 && (
            <div className="vlm-cmdk-empty">
              <span className="vlm-mono-caps text-[10px]">
                {recipes.length === 0 ? t('recipepal.noneCreate') : t('recipepal.noMatch', { query })}
              </span>
            </div>
          )}
          {filtered.map((recipe, idx) => {
            const isActive = idx === activeIndex;
            return (
              <div key={recipe.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  data-active={isActive}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectRecipe(recipe)}
                  className={`vlm-cmdk-row vlm-recipe-row${isActive ? ' is-active' : ''}`}
                >
                  {isActive && <span aria-hidden className="vlm-cmdk-row-edge" />}
                  <div className="vlm-cmdk-row-main">
                    <span className="vlm-cmdk-row-label">{recipe.name}</span>
                    {recipe.steps.length > 0 && (
                      <span className="vlm-cmdk-kb">{t('recipepal.stepCount', { count: recipe.steps.length })}</span>
                    )}
                  </div>
                  {(recipe.description || recipe.tags.length > 0) && (
                    <div className="flex items-center gap-2">
                      {recipe.description && (
                        <span className="vlm-cmdk-row-desc">{recipe.description}</span>
                      )}
                      {recipe.tags.length > 0 && (
                        <span className="flex gap-1">
                          {recipe.tags.map((tag) => (
                            <span key={tag} className="inline-block rounded-md bg-bg-overlay px-1 py-px text-[9px] text-text-tertiary">
                              {tag}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  )}
                </button>
                {isActive && (recipe.steps.length > 0 || recipe.source) && (
                  <RecipePreview recipe={recipe} />
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="vlm-cmdk-footer">
          <span className="vlm-cmdk-footer-hint">
            <span className="vlm-cmdk-kb">↑↓</span>
            <span>{t('recipepal.navigate')}</span>
          </span>
          <span className="vlm-cmdk-footer-sep" aria-hidden>·</span>
          <span className="vlm-cmdk-footer-hint">
            <span className="vlm-cmdk-kb">↩</span>
            <span>{t('recipepal.run')}</span>
          </span>
          <span className="vlm-cmdk-footer-sep" aria-hidden>·</span>
          <span className="vlm-cmdk-footer-hint">
            <span className="vlm-cmdk-kb">esc</span>
            <span>{t('recipepal.close')}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
