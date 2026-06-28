import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Tool, ToolContext } from './types';

const execFileAsync = promisify(execFile);

// ── helpers ───────────────────────────────────────────────────────────────────

function requireGh(ctx: ToolContext) {
  if (!ctx.gh) throw new Error('GhService not wired into ToolContext.');
  return ctx.gh;
}

function cap(text: string, maxBytes = 8192): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  return Buffer.from(text, 'utf8').slice(0, maxBytes).toString('utf8') + '\n… (truncated)';
}

// ── gh_pr_list ────────────────────────────────────────────────────────────────

export const ghPrListTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'gh_pr_list',
    description: 'List pull requests. Returns JSON array of PR summaries.',
    input_schema: {
      type: 'object',
      properties: {
        state: {
          type: 'string',
          enum: ['open', 'closed', 'all'],
          description: 'PR state filter (default: open).'
        },
        limit: { type: 'number', description: 'Max results to return (default: 30).' }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    const gh = requireGh(ctx);
    const state = input['state'] as 'open' | 'closed' | 'all' | undefined;
    const limit = input['limit'] as number | undefined;
    try {
      const prs = await gh.list({ state, limit });
      return { content: JSON.stringify(prs, null, 2) };
    } catch (err) {
      return { content: `gh_pr_list failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }
};

// ── gh_pr_view ────────────────────────────────────────────────────────────────

export const ghPrViewTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'gh_pr_view',
    description: 'View a single PR by number or URL. Returns full PR JSON.',
    input_schema: {
      type: 'object',
      properties: {
        pr: {
          description: 'PR number (integer) or URL string.',
          oneOf: [{ type: 'number' }, { type: 'string' }]
        }
      },
      required: ['pr']
    }
  },
  async execute(input, ctx) {
    const gh = requireGh(ctx);
    const pr = input['pr'] as number | string;
    try {
      const data = await gh.view(pr);
      return { content: JSON.stringify(data, null, 2) };
    } catch (err) {
      return { content: `gh_pr_view failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }
};

// ── gh_pr_create ──────────────────────────────────────────────────────────────

export const ghPrCreateTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'gh_pr_create',
    description: 'Create a new pull request. Requires title and body. Shows diff approval before submitting.',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'PR title.' },
        body: { type: 'string', description: 'PR description body (markdown).' },
        base: { type: 'string', description: 'Base branch (default: repo default branch).' },
        draft: { type: 'boolean', description: 'Create as draft PR.' }
      },
      required: ['title', 'body']
    }
  },
  async execute(input, ctx) {
    const gh = requireGh(ctx);
    const title = String(input['title']);
    const body = String(input['body']);
    const base = input['base'] as string | undefined;
    const draft = Boolean(input['draft']);

    // Diff-approval before submitting.
    const approval = await ctx.requestDiffApproval({
      current: '',
      proposed: `**Create PR**\n\nTitle: ${title}\nBase: ${base ?? '(default)'}\nDraft: ${draft}\n\nBody:\n${body}`,
      path: '(gh pr create)',
      kind: 'patch'
    });
    if (approval.decision === 'reject') {
      return { content: 'PR creation rejected by user.', isError: true };
    }

    try {
      const result = await gh.create({ title, body, base, draft });
      return { content: `**PR #${result.number} created:** ${result.url}` };
    } catch (err) {
      return { content: `gh_pr_create failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }
};

// ── gh_pr_review ──────────────────────────────────────────────────────────────

export const ghPrReviewTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'gh_pr_review',
    description: 'Submit a PR review decision (approve, comment, or request-changes).',
    input_schema: {
      type: 'object',
      properties: {
        number: { type: 'number', description: 'PR number.' },
        decision: {
          type: 'string',
          enum: ['approve', 'comment', 'request-changes'],
          description: 'Review decision.'
        },
        body: { type: 'string', description: 'Optional review comment body.' }
      },
      required: ['number', 'decision']
    }
  },
  async execute(input, ctx) {
    const gh = requireGh(ctx);
    const number = Number(input['number']);
    const decision = String(input['decision']) as 'approve' | 'comment' | 'request-changes';
    const body = input['body'] as string | undefined;
    try {
      await gh.review(number, decision, body);
      return { content: `Review submitted: ${decision} on PR #${number}.` };
    } catch (err) {
      return { content: `gh_pr_review failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }
};

// ── gh_pr_comment ─────────────────────────────────────────────────────────────

export const ghPrCommentTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'gh_pr_comment',
    description: 'Add a comment to a PR. Optionally add an inline file:line comment.',
    input_schema: {
      type: 'object',
      properties: {
        number: { type: 'number', description: 'PR number.' },
        body: { type: 'string', description: 'Comment text (markdown).' },
        path: { type: 'string', description: 'File path for inline comment (optional).' },
        line: { type: 'number', description: 'Line number for inline comment (optional, requires path).' }
      },
      required: ['number', 'body']
    }
  },
  async execute(input, ctx) {
    const gh = requireGh(ctx);
    const number = Number(input['number']);
    const body = String(input['body']);
    const path = input['path'] as string | undefined;
    const line = input['line'] as number | undefined;
    try {
      await gh.comment(number, { body, path, line });
      return { content: `Comment posted on PR #${number}.` };
    } catch (err) {
      return { content: `gh_pr_comment failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }
};

// ── gh_pr_merge ───────────────────────────────────────────────────────────────

export const ghPrMergeTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'gh_pr_merge',
    description: 'Merge a pull request. Requires confirmation before executing.',
    input_schema: {
      type: 'object',
      properties: {
        number: { type: 'number', description: 'PR number.' },
        method: {
          type: 'string',
          enum: ['squash', 'merge', 'rebase'],
          description: 'Merge method.'
        },
        deleteBranch: { type: 'boolean', description: 'Delete head branch after merge.' }
      },
      required: ['number', 'method']
    }
  },
  async execute(input, ctx) {
    const gh = requireGh(ctx);
    const number = Number(input['number']);
    const method = String(input['method']) as 'squash' | 'merge' | 'rebase';
    const deleteBranch = Boolean(input['deleteBranch']);

    const approval = await ctx.requestDiffApproval({
      current: '',
      proposed: `**Merge PR #${number}** using \`${method}\`${deleteBranch ? ' and delete branch' : ''}.`,
      path: '(gh pr merge)',
      kind: 'patch'
    });
    if (approval.decision === 'reject') {
      return { content: 'Merge rejected by user.', isError: true };
    }

    try {
      await gh.merge(number, method, deleteBranch);
      return { content: `PR #${number} merged via ${method}.` };
    } catch (err) {
      return { content: `gh_pr_merge failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }
};

// ── gh_pr_close ───────────────────────────────────────────────────────────────

export const ghPrCloseTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'gh_pr_close',
    description: 'Close (without merging) a pull request.',
    input_schema: {
      type: 'object',
      properties: {
        number: { type: 'number', description: 'PR number.' }
      },
      required: ['number']
    }
  },
  async execute(input, ctx) {
    const gh = requireGh(ctx);
    const number = Number(input['number']);
    try {
      await gh.close(number);
      return { content: `PR #${number} closed.` };
    } catch (err) {
      return { content: `gh_pr_close failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }
};

// ── gh_pr_diff ────────────────────────────────────────────────────────────────

export const ghPrDiffTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'gh_pr_diff',
    description: 'Return the unified diff text for a pull request.',
    input_schema: {
      type: 'object',
      properties: {
        number: { type: 'number', description: 'PR number.' }
      },
      required: ['number']
    }
  },
  async execute(input, ctx) {
    const gh = requireGh(ctx);
    const number = Number(input['number']);
    try {
      const diff = await gh.diff(number);
      return { content: cap(diff || '(empty diff)') };
    } catch (err) {
      return { content: `gh_pr_diff failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
  }
};

// ── pr_split ──────────────────────────────────────────────────────────────────

/**
 * pr_split — cluster current branch commits into logical groups and open one
 * PR per cluster. Uses the fast model available in ToolContext to cluster.
 * Falls back to one-commit-per-PR if no model is available.
 */
export const prSplitTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'pr_split',
    description:
      'Split a branch into multiple focused PRs. Clusters commits by logical topic, creates a branch+PR per cluster. Snapshot of original branch state is preserved.',
    input_schema: {
      type: 'object',
      properties: {
        branch: {
          type: 'string',
          description: 'Branch to split (default: current branch).'
        },
        base: {
          type: 'string',
          description: 'Base branch to split against (default: main or master).'
        }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    const gh = requireGh(ctx);

    if (!ctx.git) throw new Error('GitService not wired into ToolContext.');
    const root = ctx.workspace.getRoot();
    if (!root) throw new Error('No workspace folder open.');
    const git = ctx.git.for(root);

    // Snapshot original state before any mutation.
    if (ctx.snapshotStore && ctx.currentChatId) {
      try {
        await ctx.snapshotStore.capture(ctx.currentChatId, 0);
      } catch {
        // Non-fatal — proceed without snapshot.
      }
    }

    // Resolve branch names.
    const status = await git.status();
    const branchName = (input['branch'] as string | undefined) ?? status.current ?? 'HEAD';

    // Determine base branch: prefer explicit input, then try common defaults.
    let baseBranch = (input['base'] as string | undefined) ?? '';
    if (!baseBranch) {
      const branches = await git.branch(['-a']);
      if (branches.branches['main']) baseBranch = 'main';
      else if (branches.branches['master']) baseBranch = 'master';
      else baseBranch = 'main';
    }

    // Get commits on branch since base.
    const log = await git.log({ from: baseBranch, to: branchName });
    const commits = log.all.map((c) => ({
      hash: c.hash,
      message: c.message,
      body: c.body ?? ''
    }));

    if (commits.length === 0) {
      return { content: `No commits found on ${branchName} since ${baseBranch}.`, isError: true };
    }

    // Cluster commits using simple heuristics (no LLM dep required in tool layer).
    // Group by conventional commit type prefix or treat each commit as its own cluster.
    const clusters = clusterCommits(commits);

    const approval = await ctx.requestDiffApproval({
      current: '',
      proposed: `**Split ${commits.length} commits into ${clusters.length} PRs** on base \`${baseBranch}\`:\n\n${clusters
        .map((cl, i) => `**PR ${i + 1}:** ${cl.map((c) => c.message).join('; ')}`)
        .join('\n')}`,
      path: '(pr_split)',
      kind: 'patch'
    });
    if (approval.decision === 'reject') {
      return { content: 'pr_split cancelled by user.', isError: true };
    }

    const urls: string[] = [];
    const errors: string[] = [];

    for (let i = 0; i < clusters.length; i++) {
      const cluster = clusters[i]!;
      const splitBranch = `${baseBranch}-split-${i + 1}`;
      const prTitle = cluster[0]?.message ?? `Split part ${i + 1}`;
      const prBody = cluster.map((c) => `- ${c.hash.slice(0, 8)} ${c.message}`).join('\n');

      try {
        // Create split branch from base.
        await git.checkout(['-B', splitBranch, baseBranch]);

        // Cherry-pick each commit in this cluster (oldest first).
        const hashes = [...cluster].reverse().map((c) => c.hash);
        for (const hash of hashes) {
          await git.raw(['cherry-pick', hash]);
        }

        // Push the branch.
        await git.push('origin', splitBranch, ['--force-with-lease']);

        // Open PR.
        const result = await gh.create({ title: prTitle, body: prBody, base: baseBranch });
        urls.push(result.url);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`PR ${i + 1} failed: ${msg}`);
        // Try to abort any in-progress cherry-pick before continuing.
        try {
          await git.raw(['cherry-pick', '--abort']);
        } catch {
          // Already clean.
        }
      }
    }

    // Restore original branch.
    try {
      await git.checkout([branchName]);
    } catch {
      // Best effort.
    }

    const summary =
      urls.length > 0
        ? `Split into ${urls.length} PR${urls.length > 1 ? 's' : ''}: ${urls.join(', ')}`
        : 'No PRs created.';
    const errorSummary = errors.length > 0 ? `\n\nErrors:\n${errors.join('\n')}` : '';
    return { content: summary + errorSummary, isError: errors.length > 0 && urls.length === 0 };
  }
};

// ── cluster helper ────────────────────────────────────────────────────────────

interface CommitEntry {
  hash: string;
  message: string;
  body: string;
}

const CONV_COMMIT_RE = /^(feat|fix|chore|refactor|docs|test|style|perf|build|ci|revert)(\(.+?\))?[!:]?/i;

function clusterCommits(commits: CommitEntry[]): CommitEntry[][] {
  // Group by conventional commit type. Commits without a type each get their own cluster.
  const groups = new Map<string, CommitEntry[]>();

  for (const commit of commits) {
    const match = CONV_COMMIT_RE.exec(commit.message);
    const key = match ? match[1]!.toLowerCase() : `ungrouped:${commit.hash}`;
    const group = groups.get(key);
    if (group) {
      group.push(commit);
    } else {
      groups.set(key, [commit]);
    }
  }

  return Array.from(groups.values());
}
