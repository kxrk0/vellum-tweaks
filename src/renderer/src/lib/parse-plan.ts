/**
 * Plan parser — turns the agent's free-text plan markdown into the structured
 * steps the PlanReviewCard renders. Pure + dependency-free so it's unit-tested
 * directly (the card just renders the result).
 *
 * Two heading shapes are recognised, because models differ:
 *   - markdown headings:      `## Step 1 — Title`  /  `### 1. Title`
 *   - top-level numbered list: `1. **Title**`  /  `2) Title`   (column 0)
 * The numbered-list shape is what most local models (gpt-oss etc.) emit; the
 * earlier parser only matched markdown headings, so a whole numbered plan
 * collapsed into one synthetic step. The numbered shape is gated on a strict
 * 1,2,3… sequence so a stray "1." inside a step body doesn't start a new step.
 */

export interface PlanStep {
  number: number;
  title: string;
  body: string;
  actionCount: number;
}

export interface DetectedFile {
  path: string;
  status: 'touched' | 'created' | 'deleted';
}

export interface ParsedPlan {
  steps: PlanStep[];
  files: DetectedFile[];
  /** Plan title (from a `Başlık:` / `Title:` line), if the model wrote one. */
  title?: string;
  /** Plan summary / spec — the approach + reasoning the model wrote under
   *  `Özet:` / `Summary:` before the steps. This is the "content" of the plan,
   *  not a restatement of the steps. */
  summary?: string;
  /** Raw markdown for the whole plan (minus the marker). */
  raw: string;
}

function inferStatus(line: string): DetectedFile['status'] {
  const lower = line.toLowerCase();
  if (/creat|add|new|generat/.test(lower)) return 'created';
  if (/delet|remov|drop/.test(lower)) return 'deleted';
  return 'touched';
}

/** Strip surrounding markdown emphasis and a trailing colon from a step title. */
function cleanTitle(raw: string): string {
  return raw
    .trim()
    .replace(/^[*_~]{1,3}\s*/, '')
    .replace(/\s*[*_~]{1,3}$/, '')
    .replace(/:\s*$/, '')
    .trim();
}

const ACTION_LINE_RE = /^\s*(?:[-*+]\s+|\d+[.)]\s+)/;

/**
 * Pull the plan's title + summary/spec out of the preamble that precedes the
 * steps — the `Başlık:`/`Title:` line and the `Özet:`/`Summary:` block. The
 * summary may run several lines; it ends at the `Adımlar:`/`Steps:` label, the
 * first step/heading, or a blank line.
 */
function extractSpec(lines: string[]): { title?: string; summary?: string } {
  let title: string | undefined;
  const summaryLines: string[] = [];
  let inSummary = false;

  for (const raw of lines) {
    const line = raw.trim();
    // The preamble ends where the steps begin.
    if (/^\**\s*(?:Adımlar|Steps|Plan)\s*:?\s*\**\s*$/i.test(line)) break;
    if (/^#{1,4}\s/.test(line) || /^\d+[.)]\s/.test(line)) break;

    const tm = /^\**\s*(?:Başlık|Title)\s*:\**\s*(.+?)\s*\**$/i.exec(line);
    if (tm) {
      title = tm[1]!.replace(/\*\*/g, '').trim();
      inSummary = false;
      continue;
    }
    const sm = /^\**\s*(?:Özet|Summary|Overview)\s*:\**\s*(.*)$/i.exec(line);
    if (sm) {
      const rest = sm[1]!.replace(/\*\*/g, '').trim();
      if (rest) summaryLines.push(rest);
      inSummary = true;
      continue;
    }
    if (inSummary) {
      if (!line) {
        inSummary = false;
        continue;
      }
      summaryLines.push(line.replace(/\*\*/g, '').trim());
    }
  }

  return { title, summary: summaryLines.join(' ').trim() || undefined };
}

export function parsePlan(text: string): ParsedPlan {
  const lines = text.split('\n');
  const steps: PlanStep[] = [];
  const fileSet = new Map<string, DetectedFile['status']>();

  // `## Step 1` / `## 1. Title` / `### 1 — Title`
  const headingStepRe = /^#{1,4}\s+(?:Step\s+)?(\d+)[\s.:\-–—]*(.*)/i;
  // Column-0 numbered list item: `1. Title` / `2) Title`. Gated on sequence.
  const numberedStepRe = /^(\d+)[.)]\s+(.+)$/;

  interface OpenStep {
    number: number;
    title: string;
    bodyLines: string[];
  }
  let currentStep: OpenStep | null = null;
  let expectedNext = 1;

  const finaliseStep = (): void => {
    if (!currentStep) return;
    const body = currentStep.bodyLines.join('\n').trim();
    const actionCount = currentStep.bodyLines.filter((l) => ACTION_LINE_RE.test(l)).length;
    steps.push({
      number: currentStep.number,
      title: currentStep.title || `Step ${currentStep.number}`,
      body,
      actionCount,
    });
    currentStep = null;
  };

  const makeStep = (num: number, title: string): OpenStep => ({
    number: num,
    title: cleanTitle(title),
    bodyLines: [],
  });

  for (const line of lines) {
    const hm = headingStepRe.exec(line);
    if (hm) {
      finaliseStep();
      currentStep = makeStep(parseInt(hm[1]!, 10), hm[2] ?? '');
      expectedNext = currentStep.number + 1;
      continue;
    }
    const nm = numberedStepRe.exec(line);
    if (nm && parseInt(nm[1]!, 10) === expectedNext) {
      finaliseStep();
      currentStep = makeStep(parseInt(nm[1]!, 10), nm[2] ?? '');
      expectedNext = currentStep.number + 1;
      continue;
    }
    if (currentStep) {
      currentStep.bodyLines.push(line);
    }

    // File path detection — backtick-wrapped relative paths + bare path lines.
    const backtickRe = /`([^`]*\/[^`]+\.[a-zA-Z0-9]{1,10})`/g;
    let bm: RegExpExecArray | null;
    while ((bm = backtickRe.exec(line)) !== null) {
      const p = bm[1]!.trim();
      if (p && !fileSet.has(p)) fileSet.set(p, inferStatus(line));
    }
    const barePathRe = /^[\s*-]*([./\\]?[\w./\\-]+\.[a-zA-Z0-9]{1,10})\s*$/;
    const pm = barePathRe.exec(line);
    if (pm) {
      const p = pm[1]!.trim();
      if ((p.includes('/') || p.includes('\\')) && !fileSet.has(p)) {
        fileSet.set(p, inferStatus(line));
      }
    }
  }
  finaliseStep();

  const files: DetectedFile[] = [...fileSet.entries()].map(([path, status]) => ({ path, status }));

  // Neither headings nor a sequential numbered list — keep the whole thing as
  // one section so the card still renders something useful.
  if (steps.length === 0) {
    steps.push({
      number: 1,
      title: 'Plan',
      body: text.trim(),
      actionCount: text.split('\n').filter((l) => ACTION_LINE_RE.test(l)).length,
    });
  }

  const spec = extractSpec(lines);

  return { steps, files, raw: text, title: spec.title, summary: spec.summary };
}
