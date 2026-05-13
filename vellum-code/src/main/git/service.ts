import simpleGit, { type SimpleGit } from 'simple-git';

/**
 * GitService — lightweight factory that vends a cached SimpleGit instance
 * per workspace root. One instance per root prevents repeated initialisation
 * overhead across tool calls in the same session.
 */
export class GitService {
  private cache = new Map<string, SimpleGit>();

  for(workspaceRoot: string): SimpleGit {
    let instance = this.cache.get(workspaceRoot);
    if (!instance) {
      instance = simpleGit(workspaceRoot);
      this.cache.set(workspaceRoot, instance);
    }
    return instance;
  }
}
