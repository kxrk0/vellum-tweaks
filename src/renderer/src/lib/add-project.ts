import { useProjects } from '@/stores/projects';
import { useChat } from '@/stores/chat';

/**
 * Pick a folder, make it a project named after itself, bind the workspace to
 * it and kick off a DNA scan. No name prompt, no modal. The sidebar's "+"
 * and the welcome picker's last row are the same act, so they share it.
 */
export async function addProjectFromFolder(): Promise<boolean> {
  const wsApi = window.api?.workspace;
  if (!wsApi) return false;
  const chosen = await wsApi.openFolder();
  if (!chosen) return false;
  const name = chosen.split(/[\\/]/).filter(Boolean).pop() ?? chosen;
  const project = await useProjects.getState().createProject(name, chosen);
  if (!project) return false;
  // openFolder already set + hot-reloaded the main root; mirror it here.
  useChat.getState().setWorkspaceRoot(chosen);
  useProjects.getState().setActiveProjectId(project.id);
  void window.api?.dna?.run();
  return true;
}
