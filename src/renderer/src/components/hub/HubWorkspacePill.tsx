/**
 * HubWorkspacePill — the subtle "📁 project ▾" affordance that sits
 * directly under the chat input in Codex's transcript shell. We pull
 * the active project (if any) or the workspace folder tail, and on
 * click trigger the same folder-picker flow as the "Attach folder"
 * button in NewProjectModal — letting the user retarget the agent
 * without leaving the conversation.
 */

import { useCallback } from 'react';
import { FolderOpen, ChevronDown } from 'lucide-react';
import { useChat } from '@/stores/chat';
import { useProjects } from '@/stores/projects';

function pathTail(p: string | null | undefined): string {
  if (!p) return '';
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

export function HubWorkspacePill() {
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const setWorkspaceRoot = useChat((s) => s.setWorkspaceRoot);
  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeProjectId);
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

  // Display priority: project name > workspace tail > "no folder".
  const label =
    activeProject?.name ??
    pathTail(workspaceRoot) ??
    'No folder';

  const handleClick = useCallback(async () => {
    const api = window.api?.workspace;
    if (!api) return;
    const chosen = await api.openFolder();
    if (!chosen) return;
    await api.openAtPath(chosen);
    setWorkspaceRoot(chosen);
  }, [setWorkspaceRoot]);

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      className="vlm-ctx-pill min-w-0 max-w-[116px] shrink"
      title={workspaceRoot || 'Open a folder'}
    >
      <FolderOpen className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
      <span className="vlm-ctx-pill__label">{label}</span>
      <ChevronDown className="h-3 w-3 shrink-0 opacity-50" strokeWidth={2} />
    </button>
  );
}
