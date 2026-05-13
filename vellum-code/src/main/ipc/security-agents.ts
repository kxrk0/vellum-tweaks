import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import { SECURITY_AGENTS } from '../security/security-agents';
import type { SecurityAgentDefinition, SecurityRunRequest } from '../../shared/types';
import type { SubagentManager } from '../agent/subagent-manager';

/**
 * Security agents IPC handlers.
 *
 * List returns the static SECURITY_AGENTS catalogue.
 * Run dispatches the named agent through SubagentManager so it runs in
 * an isolated Agent session with its own context window.
 */
export function registerSecurityAgentHandlers(
  subagentManager: SubagentManager
): void {
  ipcMain.handle(
    IPC.SecurityAgents.List,
    (): SecurityAgentDefinition[] => SECURITY_AGENTS
  );

  ipcMain.handle(
    IPC.SecurityAgents.Run,
    async (_e, req: SecurityRunRequest): Promise<string> => {
      const def = SECURITY_AGENTS.find((a) => a.id === req.agentId);
      if (!def) throw new Error(`Unknown security agent id: ${req.agentId}`);

      // Compose a prompt that includes the agent's system context inline so
      // the subagent's first message already carries the full scope.
      const prompt = [
        `## Security Scan: ${def.name}`,
        '',
        def.systemPrompt,
      ].join('\n');

      // Fire the subagent and return its session id so the renderer can
      // track progress through the existing Subagents.Update broadcast.
      // We run it fire-and-forget from the caller's perspective — the result
      // is visible in the subagent panel and as returned text.
      void subagentManager.dispatch('investigator', prompt);
      return def.id;
    }
  );
}
