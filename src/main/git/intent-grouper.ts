import type { GitService } from './service';
import type { WorkspaceService } from '../workspace/service';
import type { Provider } from '../providers/types';
import type { IntentGroup, IntentGroupResult } from '@shared/types';
import { streamWithRetry } from '../providers/retry';

/**
 * Intent grouper — clusters the working-tree diff by INTENT rather than by
 * file, so the review surface can say "error handling added (3 files)"
 * instead of listing 12 file diffs. One fast-model call per grouping; the
 * renderer slices the raw diff client-side to show each group's hunks.
 *
 * Mirrors commit-message-generator's shape: cap the diff, stream the fast
 * model, strip fences, parse. Every failure degrades to `null` — the review
 * overlay falls back to the plain diff and NEVER breaks on this feature.
 */

export interface IntentGrouperDeps {
  gitService: GitService;
  workspace: WorkspaceService;
  summariser: () => Promise<{ provider: Provider; model: string; apiKey: string } | null>;
}

// Wider cap than commit messages (12 KB): grouping needs cross-file context.
// Head-biased split — the head carries most file headers.
const GROUP_DIFF_HEAD = 18 * 1024;
const GROUP_DIFF_TAIL = 6 * 1024;

export function capDiffForGrouping(diff: string): { text: string; truncated: boolean } {
  const bytes = Buffer.byteLength(diff, 'utf8');
  if (bytes <= GROUP_DIFF_HEAD + GROUP_DIFF_TAIL) return { text: diff, truncated: false };
  const buf = Buffer.from(diff, 'utf8');
  const head = buf.slice(0, GROUP_DIFF_HEAD).toString('utf8');
  const tail = buf.slice(-GROUP_DIFF_TAIL).toString('utf8');
  return { text: `${head}\n[...truncated middle...]\n${tail}`, truncated: true };
}

/** Files named in the diff itself — the ground truth the model must map to. */
export function diffFileList(diff: string): string[] {
  const files: string[] = [];
  const re = /^diff --git a\/.+? b\/(.+)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(diff)) !== null) {
    if (m[1]) files.push(m[1]);
  }
  return files;
}

const VALID_KINDS = new Set(['feat', 'fix', 'refactor', 'rename', 'test', 'docs', 'style', 'chore']);
const VALID_CONFIDENCE = new Set(['high', 'medium', 'low']);

export const GROUPER_SYSTEM_PROMPT = `You cluster a git diff into INTENT groups for code review.

An intent group is one coherent purpose spanning one or more files — "add error
handling to the upload path", "rename FooService to BarService", "update tests
for the new API". Mechanical fallout (renames, import updates, lockfiles)
groups together and is NEVER load-bearing.

Return STRICT JSON, nothing else — no fences, no prose:
{"groups":[{"thesis":"<one sentence, imperative, plain words>",
"kind":"feat|fix|refactor|rename|test|docs|style|chore",
"files":["<path from the provided file list>"],
"loadBearing":true|false,
"confidence":"high|medium|low"}]}

Rules:
- Every file in the provided list appears in EXACTLY one group.
- Use ONLY paths from the provided list, verbatim.
- loadBearing=true only where behaviour meaningfully changes (auth, data,
  control flow) — not for styling, tests, or mechanical edits.
- confidence reflects how sure YOU are that the thesis is what the diff does.
- 1-6 groups. Prefer fewer, cohesive groups over many fragments.`;

function stripFences(raw: string): string {
  return raw.replace(/^```[^\n]*\n?([\s\S]*?)```$/s, '$1').trim();
}

/** Parse + validate the model output against the real file list. Null = unusable. */
export function parseGroups(raw: string, realFiles: string[]): IntentGroup[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFences(raw));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const groupsRaw = (parsed as { groups?: unknown }).groups;
  if (!Array.isArray(groupsRaw) || groupsRaw.length === 0) return null;

  const realSet = new Set(realFiles);
  const seen = new Set<string>();
  const groups: IntentGroup[] = [];

  for (const g of groupsRaw) {
    if (typeof g !== 'object' || g === null) return null;
    const { thesis, kind, files, loadBearing, confidence } = g as Record<string, unknown>;
    if (typeof thesis !== 'string' || !thesis.trim()) return null;
    if (!Array.isArray(files)) return null;
    // Keep only files that actually exist in the diff; drop hallucinated paths.
    const valid = files.filter((f): f is string => typeof f === 'string' && realSet.has(f) && !seen.has(f));
    if (valid.length === 0) continue;
    for (const f of valid) seen.add(f);
    groups.push({
      thesis: thesis.trim(),
      kind: typeof kind === 'string' && VALID_KINDS.has(kind) ? (kind as IntentGroup['kind']) : 'chore',
      files: valid,
      loadBearing: loadBearing === true,
      confidence:
        typeof confidence === 'string' && VALID_CONFIDENCE.has(confidence)
          ? (confidence as IntentGroup['confidence'])
          : 'low',
    });
  }
  if (groups.length === 0) return null;

  // Any file the model missed lands in a catch-all so coverage is total.
  const missed = realFiles.filter((f) => !seen.has(f));
  if (missed.length > 0) {
    groups.push({
      thesis: 'Other changes',
      kind: 'chore',
      files: missed,
      loadBearing: false,
      confidence: 'low',
    });
  }

  // Load-bearing first, then by confidence severity (low confidence = needs
  // human eyes sooner within its tier), then larger groups first.
  const confRank = { low: 0, medium: 1, high: 2 } as const;
  groups.sort((a, b) => {
    if (a.loadBearing !== b.loadBearing) return a.loadBearing ? -1 : 1;
    if (confRank[a.confidence] !== confRank[b.confidence]) return confRank[a.confidence] - confRank[b.confidence];
    return b.files.length - a.files.length;
  });
  return groups;
}

/**
 * Group the current working-tree diff by intent. Returns null when there is
 * nothing to group or no model is available — callers show the raw diff.
 */
export async function groupDiffByIntent(deps: IntentGrouperDeps): Promise<IntentGroupResult | null> {
  const root = deps.workspace.getRoot();
  if (!root) return null;

  const git = deps.gitService.for(root);
  const rawDiff = await git.diff(['HEAD']);
  if (!rawDiff || !rawDiff.trim()) return null;

  const realFiles = diffFileList(rawDiff);
  if (realFiles.length === 0) return null;

  const fast = await deps.summariser();
  if (!fast) return null;

  const { text: diff, truncated } = capDiffForGrouping(rawDiff);

  const stream = streamWithRetry(() =>
    fast.provider.stream(
      {
        model: fast.model,
        system: GROUPER_SYSTEM_PROMPT,
        messages: [
          {
            role: 'user',
            content: `Files in this diff (use these paths verbatim):\n${realFiles.join('\n')}\n\nDiff:\n${diff}`,
          },
        ],
        tools: [],
        toolChoice: { type: 'none' },
      },
      fast.apiKey
    )
  );

  const parts: string[] = [];
  for await (const chunk of stream) {
    if (chunk.type === 'text-delta') parts.push(chunk.text);
  }

  const groups = parseGroups(parts.join(''), realFiles);
  if (!groups) return null;
  return { groups, truncated };
}
