/**
 * What a declared command tool answers with — written once, because it was
 * written twice and the two copies drifted.
 *
 * A plugin's `contributes.tools` and a skill's `tools:` are the same idea with
 * two builders: render a command, run it through the agent's shell, report
 * what came back. `plugins/plugin-tool-builder.ts` and `skills/skill-tools.ts`
 * each had their own copy of the reporting half, and only one of them was ever
 * fixed.
 *
 * The fix was the HEAD LINE. `faultShapeOf` keeps the first line of a result
 * and blanks its numbers and quoted values, and that shape is the whole of
 * what the telemetry — and therefore Marginalia's pitfalls — ever learns from
 * a failure; it is also what a reader sees first. A head of command-plus-code
 * masks to `<value> — exit <n>` whatever went wrong, so every failing tool in
 * a workspace collapsed into one indistinguishable bucket.
 *
 * The evidence for that fix came from `design_contrast`, and `design_contrast`
 * is declared in `resources/skills/vellum-design/SKILL.md` — a SKILL tool,
 * built by the file that did NOT get the fix. Mining this machine's archive
 * again on 2026-09-22, a month of conversations later: `7 design_contrast:
 * <value> — exit <n>`, still one shape.
 *
 * A non-zero exit is `exit`, not `fault`: the auditor that finds three
 * problems exits 3 and the model has to read it, and `ToolMetricsStore` counts
 * only the harness's own failures toward the rate that reaches the system
 * prompt. So is a TIMEOUT — `execute_command` and the plugin builder both say
 * so, and the skill builder said nothing, which reads as `fault` everywhere
 * downstream.
 */

import type { ToolResult } from './types';

/**
 * The first line of output worth putting in a summary.
 *
 * A script's real message is rarely its first BYTE — a blank line, a banner
 * or an indented continuation comes first often enough that taking line zero
 * would put noise where the reason belongs. Bounded, because a script that
 * writes a paragraph without newlines must not push the exit code off screen.
 */
const HEAD_CHARS = 120;
export function firstMeaningfulLine(output: string): string {
  for (const line of String(output ?? '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    return trimmed.length > HEAD_CHARS ? `${trimmed.slice(0, HEAD_CHARS)}…` : trimmed;
  }
  return '';
}

export interface CommandToolOutcome {
  /** The tool's own id — what the timeout line names. */
  name: string;
  /** The rendered command, quoted back so a caller can see what ran. */
  command: string;
  code: number | null;
  /** `undefined` where the runner does not report it — the same shape both
   *  callers already truthy-checked, written down rather than narrowed. */
  timedOut: boolean | undefined;
  timeoutMs: number;
  /** Raw output. The head line is drawn from this. */
  output: string;
  /**
   * The output as the caller wants it shown, already truncated. The two
   * builders carry different budgets (16 KB for a skill tool, 32 KB for a
   * plugin's) and that is each surface's own call, not this fold's.
   */
  body: string;
}

export function commandToolOutcome(o: CommandToolOutcome): ToolResult {
  const body = o.body || '(no output)';

  if (o.timedOut) {
    return {
      content: `${o.name} timed out after ${Math.round(o.timeoutMs / 1000)}s.\n\n${body}`,
      isError: true,
      errorKind: 'exit',
    };
  }

  const status = o.code === 0 ? 'OK' : `exit ${o.code ?? '?'}`;
  const head = o.code === 0 ? '' : firstMeaningfulLine(o.output);
  const text = `\`${o.command}\` — ${status}${head ? `: ${head}` : ''}\n\n${body}`;
  return o.code === 0
    ? { content: text }
    : { content: text, isError: true, errorKind: 'exit' as const };
}
