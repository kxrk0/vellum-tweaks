import { FolderGit2, FolderOpen } from 'lucide-react';
import { useProjects } from '@/stores/projects';
import { useChat } from '@/stores/chat';
import { useT } from '@/i18n';
import { addProjectFromFolder } from '@/lib/add-project';
import type { Project } from '@shared/types';

/**
 * ProjectPicker — the welcome screen when no repository is bound.
 *
 * One frame, one list: the repositories this app already knows, then the
 * door to a new one. It replaces a "Choose a project ▾" pill whose dropdown
 * hid the same list behind a click, and a switcher that listed every folder
 * ever opened — including ones that no longer exist. Repositories are the
 * source of truth here; a folder is a repository the moment it is opened.
 *
 * Rows are plain: name in ink, parent folder in the mono whisper, the hover
 * marked by a left edge rather than a fill (a painted row makes a list look
 * patchy). Nothing is a card inside a card.
 */

function parentOf(root: string): string {
  const parts = root.replace(/\\/g, '/').split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

export function ProjectPicker() {
  const tt = useT();
  const projects = useProjects((s) => s.projects);
  const setActiveProjectId = useProjects((s) => s.setActiveProjectId);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);
  const known = projects.filter((p): p is Project & { workspaceRoot: string } => !!p.workspaceRoot);

  const bind = async (project: Project & { workspaceRoot: string }): Promise<void> => {
    const root = await window.api?.workspace?.openAtPath(project.workspaceRoot);
    if (!root) return;
    setWorkspaceRoot(root);
    setActiveProjectId(project.id);
  };

  return (
    <div className="vlm-picker" role="group" aria-label={tt('picker.aria')}>
      {known.map((p) => (
        <button
          key={p.id}
          type="button"
          className="vlm-picker-row"
          title={p.workspaceRoot}
          onClick={() => void bind(p)}
        >
          <FolderGit2 size={13} strokeWidth={1.75} className="vlm-picker-icon" aria-hidden />
          <span className="vlm-picker-name">{p.name}</span>
          <span className="vlm-picker-path">{parentOf(p.workspaceRoot)}</span>
        </button>
      ))}
      {known.length === 0 && <div className="vlm-picker-empty">{tt('picker.empty')}</div>}
      <button
        type="button"
        className="vlm-picker-row vlm-picker-row--open"
        onClick={() => void addProjectFromFolder()}
      >
        <FolderOpen size={13} strokeWidth={1.75} className="vlm-picker-icon" aria-hidden />
        <span className="vlm-picker-name">{tt('picker.openFolder')}</span>
      </button>
    </div>
  );
}
