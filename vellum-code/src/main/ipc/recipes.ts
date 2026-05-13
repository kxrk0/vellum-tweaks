/**
 * IPC handlers for the Recipe store — Phase 27A.
 */

import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { RecipeStore, Recipe } from '../recipes/store';

export function registerRecipeHandlers(store: RecipeStore): void {
  ipcMain.handle(IPC.Recipes.List, async () => {
    return store.list();
  });

  ipcMain.handle(IPC.Recipes.Get, async (_e, id: string) => {
    return store.get(id);
  });

  ipcMain.handle(IPC.Recipes.Save, async (_e, recipe: Omit<Recipe, 'createdAt' | 'updatedAt'>) => {
    return store.save(recipe);
  });

  ipcMain.handle(IPC.Recipes.Delete, async (_e, id: string) => {
    return store.delete(id);
  });
}
