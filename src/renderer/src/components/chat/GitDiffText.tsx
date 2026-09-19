import { useMemo, useState } from 'react';

/**
 * GitDiffText — colourises a raw unified-diff string (git diff / git show
 * output): +lines green, -lines red, @@ hunk headers accented, file/index
 * headers dimmed. Shared by the git_diff/git_show tool cards and the
 * turn-level Review Changes overlay. Long diffs cap behind a one-click
 * expand. Reuses the vlm-tool-diff-* CSS.
 *
 * It carried a `review` prop once — per-line note taking for a review loop
 * that was never released. Nothing ever passed it: the only call site is the
 * tool card, with `text` alone, and `lib/review-notes.ts`, which turned the
 * collected notes into the message the agent would read, was imported by
 * nothing but its own test. A surface that can take a note nothing can
 * deliver is worse than no surface, so both went on 2026-09-19.
 */

const MAX_LINES = 400;


function diffLineClass(line: string): string {
  if (line.startsWith('@@')) return 'vlm-tool-diff-line-hunk';
  // Meta headers (file/index/mode) — dim, before the +++/--- check so those
  // marker lines don't read as additions/deletions.
  if (/^(diff --git |index |--- |\+\+\+ |new file|deleted file|similarity |rename |old mode|new mode|Binary )/.test(line)) {
    return 'vlm-tool-diff-line-context';
  }
  if (line.startsWith('+')) return 'vlm-tool-diff-line-add';
  if (line.startsWith('-')) return 'vlm-tool-diff-line-del';
  return 'vlm-tool-diff-line-context';
}

export function GitDiffText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const lines = useMemo(() => text.replace(/\n$/, '').split('\n'), [text]);
  const truncated = lines.length > MAX_LINES && !expanded;
  const shown = truncated ? lines.slice(0, MAX_LINES) : lines;
  const hidden = lines.length - MAX_LINES;

  return (
    <div className="vlm-tool-diff-block" aria-label="Diff">
      <pre>
        {shown.map((line, i) => (
          <div key={i} className={diffLineClass(line)}>
            {line || ' '}
          </div>
        ))}
        {truncated && (
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="vlm-tool-diff-line-context vlm-tool-diff-more"
          >
            {'  '}… show {hidden} more line{hidden !== 1 ? 's' : ''}
          </button>
        )}
      </pre>
    </div>
  );
}
