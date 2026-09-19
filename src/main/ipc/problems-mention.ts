import type { Diagnostic } from '@shared/types';

const PROBLEMS_MENTION_CAP = 80;

/** What the renderer's editor surface answered, and whether it answered. */
export interface DiagnosticsAnswer {
  /** False when nobody replied before the bridge's timeout. */
  answered: boolean;
  markers: Diagnostic[];
  /** How many files the answer covers — the editor's open models, which is
   *  not the workspace. Zero with `answered: true` means the surface is there
   *  and has nothing open, which is a different fact from a clean repo. */
  inspectedFiles: number;
}

/**
 * `@problems` — diagnostics from the editor surface, as a compact file:line
 * list. Same compose contract as @terminal/@git.
 *
 * Three outcomes, said apart. The bridge used to resolve an unanswered
 * request as an empty marker set, and nothing in the renderer had ever
 * subscribed to the request, so every `@problems` cost three seconds and told
 * the model a workspace with a failing typecheck had zero diagnostics. An
 * unanswered request, an inspection covering no files, and a genuinely clean
 * set are three facts the model acts on differently — and only the third one
 * is licence to believe the code is fine.
 */
export async function applyProblemsMention(
  text: string,
  diagnostics: { collect(pathFilter?: string): Promise<DiagnosticsAnswer> }
): Promise<{ context: string | null; visible: string }> {
  if (!/@problems\b/.test(text)) return { context: null, visible: text };
  const visible = text.replace(/@problems\b\s?/g, '').trim();

  let answer: DiagnosticsAnswer;
  try {
    answer = await diagnostics.collect();
  } catch {
    answer = { answered: false, markers: [], inspectedFiles: 0 };
  }

  if (!answer.answered) {
    return {
      context:
        '<!-- @problems — diagnostics could not be read: the editor surface did not answer. ' +
        'Run the project\'s typecheck with execute_command to see the real state. -->',
      visible,
    };
  }

  if (answer.inspectedFiles === 0) {
    return {
      context:
        '<!-- @problems — no files are open in the editor, so nothing was inspected. ' +
        'This is NOT a clean workspace; run the project\'s typecheck with execute_command to find out. -->',
      visible,
    };
  }

  const rank = (s: string): number => (s === 'error' ? 0 : s === 'warning' ? 1 : 2);
  const sorted = [...answer.markers].sort((a, b) => rank(a.severity) - rank(b.severity));
  const scope = `${answer.inspectedFiles} open file${answer.inspectedFiles === 1 ? '' : 's'}`;

  if (sorted.length === 0) {
    return { context: `<!-- @problems — no diagnostics in the ${scope} -->`, visible };
  }

  const shown = sorted.slice(0, PROBLEMS_MENTION_CAP);
  const lines = shown.map(
    (d) =>
      `${d.severity.toUpperCase()} ${d.path}:${d.line}:${d.col} ${d.code ? `[${d.code}] ` : ''}${d.message}`
  );
  const more = sorted.length > shown.length ? `\n… and ${sorted.length - shown.length} more` : '';
  return {
    context: `<!-- @problems — ${sorted.length} diagnostics in the ${scope} -->\n\`\`\`\n${lines.join('\n')}${more}\n\`\`\``,
    visible,
  };
}
