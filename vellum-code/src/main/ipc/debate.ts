import { ipcMain } from 'electron';
import { IPC } from '@shared/ipc-channels';
import type { DebateRunner } from '../agent/debate';
import type { DebateConfig, ConsensusResult, ProviderId } from '@shared/types';

export function registerDebateHandlers(runner: DebateRunner): void {
  ipcMain.handle(IPC.Debate.Run, (_e, config: DebateConfig) => {
    return runner.run(config);
  });

  ipcMain.handle(
    IPC.Consensus.Run,
    (
      _e,
      prompt: string,
      threadCount?: number,
      providerOverrides?: ProviderId[]
    ): Promise<ConsensusResult> => {
      return runner.runConsensus(prompt, threadCount, providerOverrides);
    }
  );
}
