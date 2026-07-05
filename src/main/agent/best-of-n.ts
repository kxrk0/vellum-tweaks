import type { BestOfNAttempt, BestOfNResult } from '@shared/types';
import type { BackgroundManager } from '../background/manager';
import type { GitService } from '../git/service';
import type { SecretStore } from '../secrets';
import { resolveFastModel } from '../providers/fast-model';
import { streamWithRetry } from '../providers/retry';
import { logger } from '../core/logger';

/**
 * Best-of-N — Codex's "generate several attempts" loop composed from parts
 * the app already has: each attempt is a BackgroundManager dispatch into its
 * own git worktree (so attempts can't trample each other or the user's
 * working tree), and a fast-model judge ranks the resulting diffs. Merging
 * the winner reuses the existing background merge path.
 *
 * Attempt prompts get a distinct lens suffix (smallest-change / robustness /
 * clarity / performance) — diversity beats N identical rolls.
 */

const LENSES = [
  'Favor the smallest correct change.',
  'Favor robustness — handle edge cases explicitly.',
  'Favor clarity and idiomatic structure.',
  'Favor a performance-conscious implementation.',
] as const;

const DIFF_PREVIEW_CHARS = 2000;
const JUDGE_DIFF_CHARS = 6000;

const JUDGE_SYSTEM = [
  'You judge N alternative code diffs that each attempt the SAME task.',
  'Score each 0-10 for correctness, completeness, and taste (higher is better).',
  'Output ONLY a JSON array — no fences, no commentary:',
  '[{"index":1,"score":7,"rationale":"one short sentence"}, …]',
  'Use the 1-based attempt index you were shown. Score 0 for an empty diff.',
].join('\n');

interface JudgeRow {
  index: number;
  score: number;
  rationale: string;
}

function parseShortstat(s: string): { filesChanged: number; insertions: number; deletions: number } {
  const files = /(\d+) files? changed/.exec(s);
  const ins = /(\d+) insertions?/.exec(s);
  const del = /(\d+) deletions?/.exec(s);
  return {
    filesChanged: files ? Number(files[1]) : 0,
    insertions: ins ? Number(ins[1]) : 0,
    deletions: del ? Number(del[1]) : 0,
  };
}

export async function runBestOfN(opts: {
  prompt: string;
  n: number;
  workspaceRoot: string;
  background: BackgroundManager;
  git: GitService;
  secrets: SecretStore;
}): Promise<BestOfNResult> {
  const n = Math.max(2, Math.min(4, Math.floor(opts.n)));

  // Base SHA before any attempt starts — every worktree diffs against this,
  // which covers both committed and still-uncommitted attempt output.
  const rootGit = opts.git.for(opts.workspaceRoot);
  const baseSha = (await rootGit.revparse(['HEAD'])).trim();

  const dispatched = [];
  for (let i = 0; i < n; i++) {
    dispatched.push(
      await opts.background.dispatch({
        prompt: `${opts.prompt}\n\n(Attempt ${i + 1} of ${n} — ${LENSES[i % LENSES.length]})`,
        isolateInWorktree: true,
      }),
    );
  }
  const ids = new Set(dispatched.map((t) => t.id));

  // Wait until every dispatched task reaches a terminal state.
  await new Promise<void>((resolve) => {
    const settled = (): boolean =>
      opts.background
        .list()
        .filter((t) => ids.has(t.id))
        .every((t) => t.status !== 'pending' && t.status !== 'running');
    if (settled()) {
      resolve();
      return;
    }
    const un = opts.background.onChange(() => {
      if (settled()) {
        un();
        resolve();
      }
    });
  });

  const finals = opts.background.list().filter((t) => ids.has(t.id));

  // Collect diffs per attempt.
  const attempts: BestOfNAttempt[] = [];
  const judgeInputs: string[] = [];
  for (const task of finals) {
    let diff = '';
    let stat = { filesChanged: 0, insertions: 0, deletions: 0 };
    if (task.worktreePath && task.status === 'completed') {
      try {
        const wt = opts.git.for(task.worktreePath);
        diff = await wt.raw(['diff', baseSha]);
        stat = parseShortstat(await wt.raw(['diff', '--shortstat', baseSha]));
      } catch (err) {
        logger.warn('[best-of-n] diff failed for', task.id, err);
      }
    }
    attempts.push({
      taskId: task.id,
      branch: task.branch,
      status: (task.status === 'completed' ? 'completed' : task.status === 'aborted' ? 'aborted' : 'failed'),
      ...stat,
      diffPreview: diff.slice(0, DIFF_PREVIEW_CHARS),
      score: 0,
      rationale: '',
      winner: false,
    });
    judgeInputs.push(diff.slice(0, JUDGE_DIFF_CHARS));
  }

  // Judge — fast model, single call over all diffs. Fails soft to unscored.
  try {
    const fast = await resolveFastModel(opts.secrets, 'anthropic');
    if (fast) {
      const user = [
        `TASK:\n${opts.prompt}`,
        ...judgeInputs.map((d, i) => `\n=== ATTEMPT ${i + 1} DIFF ===\n${d || '(empty diff)'}`),
      ].join('\n');
      const stream = streamWithRetry(() =>
        fast.fastProvider.stream(
          {
            model: fast.fastModel,
            system: JUDGE_SYSTEM,
            messages: [{ role: 'user', content: user }],
            tools: [],
            maxTokens: 800,
            temperature: 0,
          },
          fast.fastApiKey,
        ),
      );
      const parts: string[] = [];
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta' && chunk.text) parts.push(chunk.text);
      }
      const raw = parts.join('').trim().replace(/^```json?\n?/i, '').replace(/\n?```$/i, '');
      const start = raw.indexOf('[');
      const rows = JSON.parse(raw.slice(start)) as JudgeRow[];
      for (const row of rows) {
        const a = attempts[row.index - 1];
        if (!a) continue;
        a.score = Math.max(0, Math.min(10, Number(row.score) || 0));
        a.rationale = String(row.rationale ?? '').slice(0, 240);
      }
    }
  } catch (err) {
    logger.warn('[best-of-n] judge failed — attempts stay unscored:', err);
  }

  // Rank: score desc, then larger diff first (a scored empty diff loses).
  attempts.sort((a, b) => b.score - a.score || b.insertions + b.deletions - (a.insertions + a.deletions));
  const top = attempts.find((a) => a.status === 'completed' && a.filesChanged > 0);
  if (top) top.winner = true;

  return { prompt: opts.prompt, attempts };
}
