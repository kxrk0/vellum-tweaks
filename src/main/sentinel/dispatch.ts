import type { SentinelProposal } from '@shared/types';
import { buildCiFixPrompt, buildPrFixPrompt } from '@shared/pr-review-brief';

/**
 * How a proposal becomes a fleet task — the one rule both hosts (the desktop
 * and `vellum serve`) dispatch by, so a runner's sentinel starts the same task
 * the desktop's would.
 *
 * An issue is read into the brief at dispatch as fenced data with the egress
 * seatbelt armed — the `/fix-issue` path. A pull request is fixed on its head
 * (`/fix-pr`, or the red-CI fix for a `checks` proposal). Anything else is a
 * plain worktree task. `done:` commands ride as acceptance either way.
 */
export interface ProposalDispatch {
  prompt: string;
  mode: 'agent';
  isolateInWorktree: true;
  autoOpenPR: false;
  issue?: number;
  pullRequest?: number;
  fixChecks?: true;
  acceptance?: string[];
}

const ISSUE_REF = /^issue#(\d+)$/;
const PR_REF = /^pr#(\d+)$/;

export function proposalDispatch(p: Pick<SentinelProposal, 'ref' | 'source' | 'done'>, brief: string): ProposalDispatch {
  const base: ProposalDispatch = {
    prompt: brief,
    mode: 'agent',
    isolateInWorktree: true,
    autoOpenPR: false,
    ...(p.done.length ? { acceptance: [...p.done] } : {}),
  };
  const issue = p.ref ? ISSUE_REF.exec(p.ref) : null;
  if (issue) return { ...base, issue: Number(issue[1]) };
  const pr = p.ref ? PR_REF.exec(p.ref) : null;
  if (!pr) return base;
  const n = Number(pr[1]);
  return p.source === 'checks'
    ? { ...base, prompt: `${brief}\n\n${buildCiFixPrompt(n)}`, pullRequest: n, fixChecks: true }
    : { ...base, prompt: `${brief}\n\n${buildPrFixPrompt(n, null)}`, pullRequest: n };
}
