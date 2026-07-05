import { useCallback, useEffect, useState } from 'react';
import { X, Webhook, BookOpenCheck, Play, ArrowUpRight } from 'lucide-react';
import type { HookConfig, Recipe } from '@shared/types';
import { useT } from '@/i18n';

/**
 * AutomationsOverlay — the Agents Window "Automations" surface. Not a new
 * system: one panel over the two automation engines that already exist —
 * event hooks (shell commands on agent lifecycle events) and recipes
 * (reusable multi-step prompts). Lists both; runs a recipe in one click;
 * deep edits route to the existing settings tabs / recipe palette.
 */
export function AutomationsOverlay() {
  const tt = useT();
  const [open, setOpen] = useState(false);
  const [hooks, setHooks] = useState<HookConfig[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);

  useEffect(() => {
    const onOpen = (): void => setOpen(true);
    window.addEventListener('vellum:open-automations', onOpen);
    return () => window.removeEventListener('vellum:open-automations', onOpen);
  }, []);

  useEffect(() => {
    if (!open) return;
    void window.api.hooks?.list().then(setHooks).catch(() => setHooks([]));
    void window.api.recipes?.list().then(setRecipes).catch(() => setRecipes([]));
  }, [open]);

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open) return null;

  const runRecipe = (r: Recipe): void => {
    close();
    window.dispatchEvent(
      new CustomEvent('vlm:fill-chat-input', { detail: { text: `/run-recipe ${r.id} ` } })
    );
  };

  return (
    <div className="vlm-automations-scrim" onClick={close}>
      <div
        className="vlm-automations-panel"
        role="dialog"
        aria-label={tt('hub.automations')}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="vlm-automations-head">
          <span className="vlm-automations-title">{tt('hub.automations')}</span>
          <button type="button" className="vlm-automations-close" onClick={close} aria-label={tt('common.close')}>
            <X size={14} strokeWidth={2} />
          </button>
        </header>

        <section className="vlm-automations-section">
          <h3 className="vlm-automations-eyebrow">
            <Webhook size={11} strokeWidth={2} aria-hidden /> {tt('auto.hooks')}
          </h3>
          {hooks.length === 0 ? (
            <p className="vlm-automations-empty">{tt('auto.noHooks')}</p>
          ) : (
            hooks.map((h) => (
              <div key={h.id} className="vlm-automations-row">
                <span className="min-w-0 flex-1 truncate">{h.name}</span>
                <span className="vlm-automations-meta">{h.event}</span>
              </div>
            ))
          )}
          <button
            type="button"
            className="vlm-automations-link"
            onClick={() => {
              close();
              // Settings opens on the Ctrl+, accelerator the app already wires.
              window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }));
            }}
          >
            {tt('auto.manageHooks')} <ArrowUpRight size={11} aria-hidden />
          </button>
        </section>

        <section className="vlm-automations-section">
          <h3 className="vlm-automations-eyebrow">
            <BookOpenCheck size={11} strokeWidth={2} aria-hidden /> {tt('auto.recipes')}
          </h3>
          {recipes.length === 0 ? (
            <p className="vlm-automations-empty">{tt('auto.noRecipes')}</p>
          ) : (
            recipes.map((r) => (
              <div key={r.id} className="vlm-automations-row">
                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                <button
                  type="button"
                  className="vlm-automations-run"
                  onClick={() => runRecipe(r)}
                  title={tt('auto.runRecipe')}
                  aria-label={tt('auto.runRecipe')}
                >
                  <Play size={11} strokeWidth={2} />
                </button>
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
