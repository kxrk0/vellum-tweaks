import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check, Plus, Search, Folder, X } from 'lucide-react';
import { anchoredMenuStyle } from '@/lib/open-direction';
import { host } from '@/lib/host';
import { useProjects } from '@/stores/projects';
import { useChat } from '@/stores/chat';
import { useT, t } from '@/i18n';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast';
import { addProjectFromFolder } from '@/lib/add-project';
import type { Project } from '@shared/types';

/**
 * ProjectSwitch — `[V] wootch-app ⌄` under the composer (user call
 * 2026-09-05, opencode's register). The pill names the bound repository
 * by its initial and its name; the menu above it is a search box, every
 * repository that has a folder with a check on the bound one, and the
 * door to a new folder last. It replaces the ProjectPicker list that sat
 * between the headline and the input and took the welcome over.
 */

type Bound = Project & { workspaceRoot: string };
const MENU_WIDTH = 264;

export function initialOf(name: string): string {
  const ch = name.trim().charAt(0);
  return ch ? ch.toLocaleUpperCase() : '·';
}

function Initial({ name }: { name: string }) {
  return <span className="vlm-switch-initial" aria-hidden>{initialOf(name)}</span>;
}

export function ProjectSwitch() {
  const tt = useT();
  const projects = useProjects((s) => s.projects);
  const setActiveProjectId = useProjects((s) => s.setActiveProjectId);
  const declined = useProjects((s) => s.declined);
  const setDeclined = useProjects((s) => s.setDeclined);
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const menuRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const known = useMemo(
    () => projects.filter((p): p is Bound => Boolean(p.workspaceRoot)),
    [projects]
  );
  const current = known.find((p) => p.workspaceRoot === workspaceRoot) ?? null;
  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return q ? known.filter((p) => p.name.toLocaleLowerCase().includes(q)) : known;
  }, [known, query]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const close = (e: MouseEvent): void => {
      const inside = wrapRef.current?.contains(e.target as Node) || menuRef.current?.contains(e.target as Node);
      if (!inside) setOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const bind = async (project: Bound): Promise<void> => {
    setOpen(false);
    setQuery('');
    if (project.workspaceRoot === workspaceRoot) return;
    const root = await window.api?.workspace?.openAtPath(project.workspaceRoot);
    // A folder that was renamed or deleted since it was added: say so rather
    // than closing the menu on a click that visibly did nothing.
    if (!root) {
      toast.error(t('hub.folderGone', { name: project.name }));
      return;
    }
    setWorkspaceRoot(root);
    setActiveProjectId(project.id);
  };

  const add = async (): Promise<void> => {
    setOpen(false);
    setQuery('');
    await addProjectFromFolder();
  };

  // Work outside any project: the chat gets its own sandbox on its first
  // tool call (WorkspaceService.adoptScratchRoot), the same clean slate as
  // New Agent. The sidebar's rows bind a project; this is the way back out.
  const leave = (): void => {
    setOpen(false);
    setQuery('');
    void window.api?.workspace?.closeRoot?.().catch(() => {});
    setWorkspaceRoot(null);
    setActiveProjectId(null);
    setDeclined(true);
    useChat.getState().resetChat();
    host.send({ type: 'reset-chat' });
  };

  // "Choose a project" is an invitation for a chat that has nowhere to be.
  // Once the reader has answered — a project bound, a sandbox chosen on
  // purpose, or any folder bound — the invitation fades and the pill is
  // gone (user call 2026-09-06, twice: a bound project showing here as a
  // pill read as a bug). The sidebar names the project from then on.
  const invited = !current && !declined && !workspaceRoot;
  const [gone, setGone] = useState(!invited);
  useEffect(() => {
    if (invited) { setGone(false); return; }
    const t = window.setTimeout(() => setGone(true), 220);
    return () => window.clearTimeout(t);
  }, [invited]);
  if (gone) return null;

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        className={cn('vlm-switch-pill', open && 'is-open', !invited && 'is-leaving')}
        onClick={() => { setPlace(anchoredMenuStyle(wrapRef.current, MENU_WIDTH)); setOpen((v) => !v); }}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={current?.workspaceRoot}
      >
        {current ? <Initial name={current.name} /> : null}
        <span className="vlm-switch-name">{current ? current.name : tt('switch.choose')}</span>
        <ChevronDown size={11} strokeWidth={2} className="opacity-60" aria-hidden />
      </button>
      {open && createPortal(
        <div ref={menuRef} className={cn('vlm-switch-menu', 'top' in place && 'is-down')} style={place} role="listbox" aria-label={tt('switch.aria')}>
          <label className="vlm-switch-search">
            <Search size={12} strokeWidth={1.75} aria-hidden />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { setOpen(false); setQuery(''); }
                if (e.key === 'Enter' && shown[0]) void bind(shown[0]);
              }}
              placeholder={tt('switch.search')}
              spellCheck={false}
            />
          </label>
          <div className="vlm-switch-list">
            {shown.map((p) => (
              <button
                key={p.id}
                type="button"
                role="option"
                aria-selected={p.id === current?.id}
                className={cn('vlm-switch-row', p.id === current?.id && 'is-current')}
                onClick={() => void bind(p)}
                title={p.workspaceRoot}
              >
                <Folder size={13} strokeWidth={1.75} className="vlm-switch-row-icon" aria-hidden />
                <span className="vlm-switch-row-name">{p.name}</span>
                {p.id === current?.id && <Check size={11} strokeWidth={2} aria-hidden />}
              </button>
            ))}
            {shown.length === 0 && <div className="vlm-switch-empty">{tt('switch.none')}</div>}
          </div>
          <div className="vlm-switch-foot">
            <button type="button" className="vlm-switch-row" onClick={() => void add()}>
              <Plus size={13} strokeWidth={1.75} className="vlm-switch-row-icon" aria-hidden />
              <span className="vlm-switch-row-name">{tt('switch.add')}</span>
            </button>
            {current && (
              <button type="button" className="vlm-switch-row" onClick={leave}>
                <X size={13} strokeWidth={1.75} className="vlm-switch-row-icon" aria-hidden />
                <span className="vlm-switch-row-name">{tt('switch.noProject')}</span>
              </button>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
