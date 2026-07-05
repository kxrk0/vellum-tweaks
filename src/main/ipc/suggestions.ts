import { ipcMain } from 'electron';
import { IPC } from '../../shared/ipc-channels';
import type { SuggestedTask } from '../../shared/types';
import type { GitService } from '../git/service';
import type { WorkspaceService } from '../workspace/service';

const MAX_SUGGESTIONS = 3;

/**
 * Workspace-derived suggested tasks (Codex's welcome-chip register).
 * Deterministic templates over signals we already track — churn, git
 * status — no model call, so the welcome screen never waits on a
 * provider. Empty array when there's no workspace or no signal.
 */
export function registerSuggestionsHandlers(
  git: GitService,
  workspace: WorkspaceService
): void {
  ipcMain.handle(IPC.Suggestions.Get, async (): Promise<SuggestedTask[]> => {
    const root = workspace.getRoot();
    if (!root) return [];
    const out: SuggestedTask[] = [];

    // Dirty working tree — review + commit is the highest-signal next step.
    try {
      const status = await git.for(root).status();
      const dirty = status.files.length;
      if (dirty > 0) {
        out.push({
          label: `Review ${dirty} uncommitted change${dirty === 1 ? '' : 's'}`,
          prompt:
            'Look at the uncommitted changes in the working tree (git_status + git_diff), summarise what they do, flag anything suspicious, and propose a commit split with messages.',
        });
      }
      if (status.ahead > 0) {
        out.push({
          label: `${status.ahead} unpushed commit${status.ahead === 1 ? '' : 's'}`,
          prompt: `Review the ${status.ahead} unpushed local commits (git_log + git_show) and summarise what would land on the remote if I push now — call out anything risky.`,
        });
      }
    } catch {
      // Not a repo — churn below will also be empty; fall through.
    }

    // Highest-churn file — the defect-density hotspot.
    const churn = git.churnSummary(root);
    const hottest = churn[0];
    if (hottest && out.length < MAX_SUGGESTIONS) {
      const file = hottest.replace(/ \(\d+ changes\)$/, '');
      out.push({
        label: `Harden ${file.split('/').pop()}`,
        prompt: `\`${file}\` is the highest-churn file in this repo (${hottest}). Read it, identify its riskiest logic, and either add missing tests or propose a targeted hardening refactor — smallest diff that reduces regression risk.`,
      });
    }

    // Fallback so a fresh clone still gets one useful chip.
    if (out.length === 0) {
      out.push({
        label: 'Map this codebase',
        prompt:
          'Explore this repository and give me an architecture tour: the main subsystems, how data flows between them, where the entry points are, and the three files I should read first.',
      });
    }

    return out.slice(0, MAX_SUGGESTIONS);
  });
}
