import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { SkillLoader } from '../skills/loader';
import type { SkillExecutor } from '../skills/executor';
import type { SkillFrontmatter } from '../skills/loader';

/**
 * Register IPC handlers for the skill engine.
 * Changed broadcasts are emitted directly from SkillLoader.
 */
export function registerSkillHandlers(loader: SkillLoader, executor: SkillExecutor): void {
  ipcMain.handle(IPC.Skills.List, async () => {
    const entries = await loader.loadAll();
    return entries.map((e) => ({
      id: e.id,
      name: e.name,
      description: e.description,
      source: e.source,
      paths: e.frontmatter.paths ?? [],
      hasArguments: (e.frontmatter.arguments?.length ?? 0) > 0,
      disableModelInvocation: e.frontmatter['disable-model-invocation'] ?? false
    }));
  });

  ipcMain.handle(IPC.Skills.Get, (_e, id: string) => {
    const entry = loader.get(id);
    if (!entry) return null;
    return entry;
  });

  ipcMain.handle(
    IPC.Skills.Save,
    async (
      _e,
      id: string,
      frontmatter: SkillFrontmatter,
      body: string
    ) => {
      await loader.save(id, frontmatter, body);
    }
  );

  ipcMain.handle(IPC.Skills.Delete, async (_e, id: string) => {
    await loader.delete(id);
  });

  ipcMain.handle(
    IPC.Skills.Execute,
    async (_e, skillId: string, args: Record<string, string>) => {
      return executor.execute(skillId, args);
    }
  );
}
