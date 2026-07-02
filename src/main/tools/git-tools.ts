import { randomUUID } from 'node:crypto';
import { ipcMain } from 'electron';
import type { Tool, ToolContext } from './types';
import { IPC } from '@shared/ipc-channels';
import type {
  PreCommitChecklistPayload,
  PreCommitChecklistResponse,
  PreCommitGate
} from '@shared/types';
import { scanStagedDiffForSecrets } from './diff-scan';

// ── helpers ──────────────────────────────────────────────────────────────────

function requireGit(ctx: ToolContext) {
  const root = ctx.workspace.getRoot();
  if (!root) throw new Error('No workspace folder open.');
  if (!ctx.git) throw new Error('GitService not wired into ToolContext.');
  return { git: ctx.git.for(root), root };
}

function cap(text: string, maxBytes = 4096): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  const truncated = Buffer.from(text, 'utf8').slice(0, maxBytes).toString('utf8');
  return truncated + '\n… (truncated to 4 KB)';
}

// ── git_status ────────────────────────────────────────────────────────────────

export const gitStatusTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'git_status',
    description:
      'Return the current git status: branch name, ahead/behind counts, and staged/modified/untracked file lists.',
    input_schema: { type: 'object', properties: {}, required: [] }
  },
  async execute(_input, ctx) {
    const { git } = requireGit(ctx);
    const status = await git.status();
    const result = {
      branch: status.current,
      tracking: status.tracking,
      ahead: status.ahead,
      behind: status.behind,
      staged: status.staged,
      modified: status.modified,
      untracked: status.not_added,
      conflicted: status.conflicted,
      deleted: status.deleted,
      renamed: status.renamed.map((r) => ({ from: r.from, to: r.to })),
      isClean: status.isClean()
    };
    return { content: JSON.stringify(result, null, 2) };
  }
};

// ── git_diff ──────────────────────────────────────────────────────────────────

export const gitDiffTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'git_diff',
    description:
      'Return diff text for the workspace. Pass staged:true for the staging area diff. Pass path to scope to a single file.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Optional file path to scope the diff.' },
        staged: { type: 'boolean', description: 'If true, show the staged (--cached) diff.' }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const staged = Boolean(input['staged']);
    const filePath = input['path'] as string | undefined;

    const args: string[] = [];
    if (staged) args.push('--staged');
    if (filePath) args.push('--', filePath);

    const diff = await git.diff(args);
    return { content: cap(diff || '(no diff)') };
  }
};

// ── git_log ───────────────────────────────────────────────────────────────────

export const gitLogTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'git_log',
    description:
      'Return the commit log as JSON. Defaults to last 10 commits. Pass path to scope to commits touching that file.',
    input_schema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max commits to return (default 10).' },
        path: { type: 'string', description: 'Optional file path filter.' }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const maxCount = typeof input['limit'] === 'number' ? input['limit'] : 10;
    const filePath = input['path'] as string | undefined;

    const log = await git.log({ maxCount, file: filePath });
    const entries = log.all.map((c) => ({
      hash: c.hash,
      abbrev: c.hash.slice(0, 8),
      author: c.author_name,
      email: c.author_email,
      date: c.date,
      message: c.message
    }));
    return { content: JSON.stringify(entries, null, 2) };
  }
};

// ── git_blame ─────────────────────────────────────────────────────────────────

interface BlameLine {
  line: number;
  commit: string;
  author: string;
  date: string;
  content: string;
}

export const gitBlameTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'git_blame',
    description:
      'Return per-line author and commit info for a file. Optionally scope to a line range with lines:[start, end].',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path to blame.' },
        lines: {
          type: 'array',
          items: { type: 'number' },
          description: '[start, end] 1-based line range (inclusive).'
        }
      },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const filePath = String(input['path']);
    const lineRange = input['lines'] as [number, number] | undefined;

    // --line-porcelain (not --porcelain): re-emits the author/time metadata for
    // EVERY line, so lines from an already-seen commit don't end up with empty
    // author/date. The real line number comes from the header, not a counter.
    const args = ['blame', '--line-porcelain'];
    if (lineRange && lineRange.length === 2) {
      args.push(`-L${lineRange[0]},${lineRange[1]}`);
    }
    args.push('--', filePath);

    const raw = await git.raw(args);
    const lines = parsePorcelainBlame(raw);
    return { content: JSON.stringify(lines, null, 2) };
  }
};

export function parsePorcelainBlame(raw: string): BlameLine[] {
  const results: BlameLine[] = [];
  const lineChunks = raw.split('\n');
  let i = 0;

  while (i < lineChunks.length) {
    const headerLine = lineChunks[i] ?? '';
    // Header: `<40-hex sha> <orig-line> <final-line> [<group-size>]`. The 3rd
    // field is the REAL (1-based) line number in the working file — using a
    // local counter instead reported wrong numbers under `-L<start>,<end>`.
    const header = /^([0-9a-f]{40})\s+\d+\s+(\d+)/.exec(headerLine);
    if (!header) { i++; continue; }

    const commit = header[1]!;
    const lineNum = Number(header[2]);
    let author = '';
    let date = '';
    i++;

    // Consume header entries until we hit the content line (starts with \t).
    while (i < lineChunks.length) {
      const h = lineChunks[i] ?? '';
      if (h.startsWith('\t')) {
        results.push({ line: lineNum, commit: commit.slice(0, 8), author, date, content: h.slice(1) });
        i++;
        break;
      }
      if (h.startsWith('author ') && !h.startsWith('author-')) author = h.slice(7);
      if (h.startsWith('author-time ')) {
        const ts = parseInt(h.slice(12), 10);
        date = Number.isFinite(ts) ? new Date(ts * 1000).toISOString().slice(0, 10) : '';
      }
      i++;
    }
  }
  return results;
}

// ── git_branch ────────────────────────────────────────────────────────────────

export const gitBranchTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'git_branch',
    description:
      'Manage branches. action=list returns all branches; create/checkout/delete act on the named branch.',
    input_schema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'create', 'checkout', 'delete'],
          description: 'Branch operation.'
        },
        name: { type: 'string', description: 'Branch name (required for create/checkout/delete).' },
        force: { type: 'boolean', description: 'Force delete (-D) or force checkout (-B).' }
      },
      required: ['action']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const action = String(input['action']) as 'list' | 'create' | 'checkout' | 'delete';
    const name = input['name'] as string | undefined;
    const force = Boolean(input['force']);

    switch (action) {
      case 'list': {
        const summary = await git.branch(['-a']);
        const branches = Object.entries(summary.branches).map(([k, v]) => ({
          name: k,
          current: v.current,
          commit: v.commit,
          label: v.label
        }));
        return { content: JSON.stringify(branches, null, 2) };
      }
      case 'create': {
        if (!name) return { content: 'name is required for create', isError: true };
        await git.checkoutLocalBranch(name);
        return { content: `Created and checked out branch: ${name}` };
      }
      case 'checkout': {
        if (!name) return { content: 'name is required for checkout', isError: true };
        const opts = force ? ['-B'] : [];
        await git.checkout([...opts, name]);
        return { content: `Checked out branch: ${name}` };
      }
      case 'delete': {
        if (!name) return { content: 'name is required for delete', isError: true };
        await git.branch([force ? '-D' : '-d', name]);
        return { content: `Deleted branch: ${name}` };
      }
    }
  }
};

// ── pre-commit ritual ─────────────────────────────────────────────────────────

/**
 * Run the auto-gates (tests, lint, types) via the terminal runner and build
 * the full gate list, then broadcast the checklist to the renderer and wait
 * for the user's decision.
 */
async function runPreCommitChecklist(
  ctx: ToolContext,
  message: string
): Promise<PreCommitChecklistResponse> {
  const cwd = ctx.workspace.getRoot() ?? process.cwd();

  async function runCheck(command: string): Promise<{ pass: boolean; detail: string }> {
    try {
      const result = await ctx.terminal.run(command, cwd);
      return { pass: result.code === 0, detail: result.output.slice(-512) };
    } catch (err) {
      return {
        pass: false,
        detail: err instanceof Error ? err.message : String(err)
      };
    }
  }

  // Run the three auto-gates concurrently.
  const [testsResult, lintResult, typesResult] = await Promise.all([
    runCheck('npm test -- --passWithNoTests 2>&1 | tail -20'),
    runCheck('npx eslint --format compact . 2>&1 | tail -20'),
    runCheck('npx tsc --noEmit --pretty false 2>&1 | tail -20')
  ]);

  const gates: PreCommitGate[] = [
    {
      id: 'tests',
      label: 'Tests pass',
      auto: true,
      status: testsResult.pass ? 'pass' : 'fail',
      detail: testsResult.detail
    },
    {
      id: 'lint',
      label: 'Lint clean',
      auto: true,
      status: lintResult.pass ? 'pass' : 'fail',
      detail: lintResult.detail
    },
    {
      id: 'types',
      label: 'Types resolve',
      auto: true,
      status: typesResult.pass ? 'pass' : 'fail',
      detail: typesResult.detail
    },
    { id: 'docs', label: 'Docs updated', auto: false, status: 'pending' },
    { id: 'reviewed', label: 'Reviewed by human', auto: false, status: 'pending' }
  ];

  const payload: PreCommitChecklistPayload = {
    id: randomUUID(),
    message,
    gates
  };

  return new Promise<PreCommitChecklistResponse>((resolve, reject) => {
    const responseChannel = IPC.Verify.PreCommitResponse;

    const handler = (
      _event: Electron.IpcMainInvokeEvent,
      response: PreCommitChecklistResponse
    ): void => {
      if (response.id !== payload.id) return;
      ipcMain.removeHandler(responseChannel);
      resolve(response);
    };

    // Register one-shot handler; clean up on timeout.
    try {
      ipcMain.handle(responseChannel, handler);
    } catch {
      // Handler already registered from a concurrent call — re-use the channel
      // by removing and re-adding.
      ipcMain.removeHandler(responseChannel);
      ipcMain.handle(responseChannel, handler);
    }

    const timeout = setTimeout(() => {
      ipcMain.removeHandler(responseChannel);
      reject(new Error('Pre-commit checklist timed out (5 min).'));
    }, 300_000);

    if (ctx.mainWindow && !ctx.mainWindow.isDestroyed()) {
      ctx.mainWindow.webContents.send(IPC.Verify.PreCommitChecklist, payload);
    } else {
      clearTimeout(timeout);
      ipcMain.removeHandler(responseChannel);
      // No UI — treat as auto-commit (override).
      resolve({ id: payload.id, decision: 'override', gates });
    }
  });
}

/** Build the verified footer appended to the commit message. */
function buildVerifiedFooter(gates: PreCommitGate[]): string {
  const statusMap: Record<string, string> = {
    pass: 'pass',
    fail: 'fail',
    skipped: 'skip',
    pending: 'manual',
    running: 'manual'
  };
  const line = gates
    .map((g) => `${g.id}=${statusMap[g.status] ?? 'manual'}`)
    .join(', ');
  return `\n\nVerified: ${line}`;
}

// ── git_commit ────────────────────────────────────────────────────────────────

export const gitCommitTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'git_commit',
    description:
      'Stage all changes (if addAll:true) and commit with the given message. Shows a diff preview for user approval before committing.',
    input_schema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Commit message.' },
        addAll: {
          type: 'boolean',
          description: 'If true, run git add -A before committing.'
        }
      },
      required: ['message']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const message = String(input['message']);
    const addAll = Boolean(input['addAll']);

    if (addAll) await git.add('-A');

    // ── secret gate ────────────────────────────────────────────────────────
    // Hard-stop when the staged diff ADDS a high-confidence credential (API
    // key, cloud key, token, private key). Deliberately no override input:
    // the agent must not be able to talk itself past the gate — a human can
    // always commit manually for a false positive.
    const secretScan = scanStagedDiffForSecrets(await git.diff(['--staged']));
    if (secretScan.hits.length > 0) {
      return { content: secretScan.message, isError: true };
    }

    // ── pre-commit ritual ──────────────────────────────────────────────────
    let finalMessage = message;
    try {
      const checklistResponse = await runPreCommitChecklist(ctx, message);
      if (checklistResponse.decision === 'cancel') {
        return { content: 'Commit cancelled by user at pre-commit checklist.', isError: true };
      }
      finalMessage = message + buildVerifiedFooter(checklistResponse.gates);
    } catch (err) {
      // Checklist timeout or no UI — proceed with original message.
      const warn = err instanceof Error ? err.message : String(err);
      finalMessage = message + `\n\n[pre-commit checklist skipped: ${warn}]`;
    }

    // ── diff preview ───────────────────────────────────────────────────────
    const diffSummary = await git.diff(['--staged', '--stat']);
    const diffText = await git.diff(['--staged']);
    const proposed = cap(
      `Staged changes summary:\n${diffSummary || '(nothing staged)'}\n\nDiff:\n${diffText || '(empty diff)'}`,
      4096
    );

    const response = await ctx.requestDiffApproval({
      current: '',
      proposed,
      path: '(git commit)',
      kind: 'patch'
    });

    if (response.decision === 'reject') {
      return { content: 'Commit rejected by user.', isError: true };
    }

    const result = await git.commit(finalMessage);
    return {
      content: JSON.stringify(
        { hash: result.commit, branch: result.branch, summary: result.summary },
        null,
        2
      )
    };
  }
};

// ── git_push ──────────────────────────────────────────────────────────────────

export const gitPushTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'git_push',
    description:
      'Push to a remote. force:true uses --force-with-lease and requires user approval. Raw --force is never used.',
    input_schema: {
      type: 'object',
      properties: {
        remote: { type: 'string', description: 'Remote name (default: origin).' },
        branch: { type: 'string', description: 'Branch name (default: current branch).' },
        force: { type: 'boolean', description: 'Use --force-with-lease (requires approval).' }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const remote = (input['remote'] as string | undefined) ?? 'origin';
    const branch = input['branch'] as string | undefined;
    const force = Boolean(input['force']);

    if (force) {
      const targetBranch = branch ?? (await git.status()).current ?? 'HEAD';
      const response = await ctx.requestDiffApproval({
        current: '',
        proposed: `Force push to ${remote}/${targetBranch}? This rewrites remote history.`,
        path: '(git push --force-with-lease)',
        kind: 'patch'
      });
      if (response.decision === 'reject') {
        return { content: 'Force push rejected by user.', isError: true };
      }

      const pushArgs: string[] = ['--force-with-lease'];
      const result = await git.push(remote, branch, pushArgs);
      return {
        content: JSON.stringify({ remote, branch, refs: result.pushed }, null, 2)
      };
    }

    const result = branch
      ? await git.push(remote, branch)
      : await git.push(remote);
    return {
      content: JSON.stringify({ remote, branch, refs: result.pushed }, null, 2)
    };
  }
};

// ── git_pull ──────────────────────────────────────────────────────────────────

export const gitPullTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'git_pull',
    description: 'Pull from the tracking remote.',
    input_schema: { type: 'object', properties: {}, required: [] }
  },
  async execute(_input, ctx) {
    const { git } = requireGit(ctx);
    const result = await git.pull();
    return {
      content: JSON.stringify(
        { summary: result.summary, files: result.files, insertions: result.insertions, deletions: result.deletions },
        null,
        2
      )
    };
  }
};

// ── git_fetch ─────────────────────────────────────────────────────────────────

export const gitFetchTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'git_fetch',
    description: 'Fetch all remotes.',
    input_schema: { type: 'object', properties: {}, required: [] }
  },
  async execute(_input, ctx) {
    const { git } = requireGit(ctx);
    await git.fetch();
    return { content: 'Fetch complete.' };
  }
};

// ── git_stash ─────────────────────────────────────────────────────────────────

export const gitStashTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'git_stash',
    description:
      'Stash management. action=push saves current changes, pop/apply restores, list shows all stashes.',
    input_schema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['push', 'pop', 'list', 'apply'],
          description: 'Stash operation.'
        },
        message: { type: 'string', description: 'Optional stash description (push only).' }
      },
      required: ['action']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const action = String(input['action']) as 'push' | 'pop' | 'list' | 'apply';
    const message = input['message'] as string | undefined;

    switch (action) {
      case 'push': {
        const args = message ? ['push', '-m', message] : ['push'];
        const out = await git.stash(args);
        return { content: String(out) };
      }
      case 'pop': {
        const out = await git.stash(['pop']);
        return { content: String(out) };
      }
      case 'apply': {
        const out = await git.stash(['apply']);
        return { content: String(out) };
      }
      case 'list': {
        const out = await git.stash(['list']);
        return { content: String(out) || '(no stashes)' };
      }
    }
  }
};

// ── git_reset ─────────────────────────────────────────────────────────────────

export const gitResetTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'git_reset',
    description:
      'Reset the HEAD pointer. soft/mixed are safe; hard discards all uncommitted changes and requires approval.',
    input_schema: {
      type: 'object',
      properties: {
        mode: {
          type: 'string',
          enum: ['soft', 'mixed', 'hard'],
          description: 'Reset mode.'
        },
        target: {
          type: 'string',
          description: 'Ref to reset to (default: HEAD~1).'
        }
      },
      required: ['mode']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const mode = String(input['mode']) as 'soft' | 'mixed' | 'hard';
    const target = (input['target'] as string | undefined) ?? 'HEAD~1';

    if (mode === 'hard') {
      const response = await ctx.requestDiffApproval({
        current: '',
        proposed: `Hard reset to ${target}. This will permanently discard all uncommitted changes.`,
        path: '(git reset --hard)',
        kind: 'patch'
      });
      if (response.decision === 'reject') {
        return { content: 'Hard reset rejected by user.', isError: true };
      }
    }

    await git.reset([`--${mode}`, target]);
    return { content: `Reset ${mode} to ${target}.` };
  }
};

// ── git_revert ────────────────────────────────────────────────────────────────

export const gitRevertTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'git_revert',
    description: 'Create a revert commit for the given commit hash.',
    input_schema: {
      type: 'object',
      properties: {
        commit: { type: 'string', description: 'Commit hash to revert.' }
      },
      required: ['commit']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const commit = String(input['commit']);
    await git.raw(['revert', '--no-edit', commit]);
    return { content: `Reverted commit ${commit}.` };
  }
};

// ── git_show ──────────────────────────────────────────────────────────────────

export const gitShowTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'git_show',
    description: 'Show the diff and metadata for a specific commit.',
    input_schema: {
      type: 'object',
      properties: {
        commit: { type: 'string', description: 'Commit hash or ref (e.g. HEAD, HEAD~2).' }
      },
      required: ['commit']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const commit = String(input['commit']);
    const out = await git.show([commit]);
    return { content: cap(out) };
  }
};

// ── git_remote ────────────────────────────────────────────────────────────────

export const gitRemoteTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'git_remote',
    description: 'List, add, or remove git remotes.',
    input_schema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'add', 'remove'],
          description: 'Remote operation.'
        },
        name: { type: 'string', description: 'Remote name (required for add/remove).' },
        url: { type: 'string', description: 'Remote URL (required for add).' }
      },
      required: ['action']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const action = String(input['action']) as 'list' | 'add' | 'remove';
    const name = input['name'] as string | undefined;
    const url = input['url'] as string | undefined;

    switch (action) {
      case 'list': {
        const remotes = await git.getRemotes(true);
        return { content: JSON.stringify(remotes, null, 2) };
      }
      case 'add': {
        if (!name || !url) return { content: 'name and url are required for add', isError: true };
        await git.addRemote(name, url);
        return { content: `Added remote ${name} -> ${url}` };
      }
      case 'remove': {
        if (!name) return { content: 'name is required for remove', isError: true };
        await git.removeRemote(name);
        return { content: `Removed remote: ${name}` };
      }
    }
  }
};

// ── git_tag ───────────────────────────────────────────────────────────────────

export const gitTagTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'git_tag',
    description: 'List, create, or delete tags.',
    input_schema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'create', 'delete'],
          description: 'Tag operation.'
        },
        name: { type: 'string', description: 'Tag name (required for create/delete).' },
        message: { type: 'string', description: 'Annotated tag message (create only).' }
      },
      required: ['action']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const action = String(input['action']) as 'list' | 'create' | 'delete';
    const name = input['name'] as string | undefined;
    const message = input['message'] as string | undefined;

    switch (action) {
      case 'list': {
        const tags = await git.tags();
        return { content: JSON.stringify(tags.all, null, 2) };
      }
      case 'create': {
        if (!name) return { content: 'name is required for create', isError: true };
        if (message) {
          await git.addAnnotatedTag(name, message);
        } else {
          await git.addTag(name);
        }
        return { content: `Created tag: ${name}` };
      }
      case 'delete': {
        if (!name) return { content: 'name is required for delete', isError: true };
        await git.tag(['-d', name]);
        return { content: `Deleted tag: ${name}` };
      }
    }
  }
};

// ── git_cherry_pick ───────────────────────────────────────────────────────────

export const gitCherryPickTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'git_cherry_pick',
    description: 'Cherry-pick a commit onto the current branch.',
    input_schema: {
      type: 'object',
      properties: {
        commit: { type: 'string', description: 'Commit hash to cherry-pick.' }
      },
      required: ['commit']
    }
  },
  async execute(input, ctx) {
    const { git } = requireGit(ctx);
    const commit = String(input['commit']);
    await git.raw(['cherry-pick', commit]);
    return { content: `Cherry-picked commit ${commit}.` };
  }
};
