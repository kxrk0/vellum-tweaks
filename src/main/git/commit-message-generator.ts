import type { GitService } from './service';
import type { WorkspaceService } from '../workspace/service';
import type { Provider } from '../providers/types';
import { streamWithRetry } from '../providers/retry';

export interface CommitMessageDeps {
  gitService: GitService;
  workspace: WorkspaceService;
  summariser: () => Promise<{ provider: Provider; model: string; apiKey: string } | null>;
}

export const DIFF_HALF = 6 * 1024; // 6 KB each side → 12 KB max

export function capDiff(diff: string): string {
  const bytes = Buffer.byteLength(diff, 'utf8');
  if (bytes <= DIFF_HALF * 2) return diff;
  const buf = Buffer.from(diff, 'utf8');
  const head = buf.slice(0, DIFF_HALF).toString('utf8');
  const tail = buf.slice(-DIFF_HALF).toString('utf8');
  return `${head}\n[...truncated middle...]\n${tail}`;
}

export const SYSTEM_PROMPT = `You generate Conventional Commit messages for staged diffs.

Format STRICTLY:
  <type>(<optional-scope>): <subject>

  <optional body — blank line above, wrap at 72 chars>

  <optional footer: BREAKING CHANGE, fixes #123>

Allowed types: feat, fix, chore, refactor, docs, test, style, perf, ci, build.
Pick the type by what dominates the diff. Subject under 60 chars, imperative mood
("add X" not "added X"). Include a body only when the subject alone isn't enough
to understand the change. Output ONLY the commit message — no preamble, no fences.`;

export async function generateCommitMessage(deps: CommitMessageDeps): Promise<string> {
  const root = deps.workspace.getRoot();
  if (!root) throw new Error('No workspace folder open.');

  const git = deps.gitService.for(root);
  const rawDiff = await git.diff(['--staged']);

  if (!rawDiff || !rawDiff.trim()) {
    throw new Error('No staged changes — stage files first (git add ...).');
  }

  const fast = await deps.summariser();
  if (!fast) {
    throw new Error('No API key configured. Open Settings to add one.');
  }

  const diff = capDiff(rawDiff);

  const stream = streamWithRetry(() => fast.provider.stream(
    {
      model: fast.model,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: `Generate a Conventional Commit message for this staged diff.\n\nDiff:\n${diff}`
        }
      ],
      tools: [],
      toolChoice: { type: 'none' }
    },
    fast.apiKey
  ));

  const parts: string[] = [];
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') parts.push(chunk.text);
  }

  const raw = parts.join('').trim();
  // Strip surrounding markdown fences if the model ignores instructions.
  const stripped = raw.replace(/^```[^\n]*\n?([\s\S]*?)```$/s, '$1').trim();
  if (!stripped) throw new Error('Model returned an empty commit message.');
  return stripped;
}
