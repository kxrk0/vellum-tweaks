import fs from 'node:fs/promises';
import path from 'node:path';

export interface FileCoverage {
  path: string;
  totalLines: number;
  coveredLines: number;
  uncoveredLines: number[];
  partiallyCovered: number[];
}

/* ------------------------------------------------------------------ */
/* lcov parser                                                          */
/* ------------------------------------------------------------------ */

function parseLcov(content: string, workspaceRoot: string): FileCoverage[] {
  const results: FileCoverage[] = [];
  let current: {
    path: string;
    hits: Map<number, number>;
  } | null = null;

  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === 'end_of_record') {
      if (current) {
        results.push(buildFromHitsMap(current.path, current.hits));
        current = null;
      }
      continue;
    }
    if (line.startsWith('SF:')) {
      const filePath = line.slice(3).trim();
      current = {
        path: path.isAbsolute(filePath)
          ? filePath
          : path.join(workspaceRoot, filePath),
        hits: new Map()
      };
      continue;
    }
    if (line.startsWith('DA:') && current) {
      const parts = line.slice(3).split(',');
      const lineNo = parseInt(parts[0] ?? '0', 10);
      const hitCount = parseInt(parts[1] ?? '0', 10);
      if (!isNaN(lineNo) && !isNaN(hitCount)) {
        current.hits.set(lineNo, hitCount);
      }
    }
  }

  return results;
}

function buildFromHitsMap(
  filePath: string,
  hits: Map<number, number>
): FileCoverage {
  const uncoveredLines: number[] = [];
  const partiallyCovered: number[] = [];
  let coveredLines = 0;

  for (const [lineNo, hitCount] of hits) {
    if (hitCount === 0) {
      uncoveredLines.push(lineNo);
    } else {
      coveredLines++;
    }
  }

  return {
    path: filePath,
    totalLines: hits.size,
    coveredLines,
    uncoveredLines,
    partiallyCovered
  };
}

/* ------------------------------------------------------------------ */
/* istanbul json-final parser                                           */
/* ------------------------------------------------------------------ */

interface IstanbulStatementMap {
  [key: string]: { start: { line: number }; end: { line: number } };
}

interface IstanbulFileCoverage {
  s: Record<string, number>;
  statementMap: IstanbulStatementMap;
  b?: Record<string, number[]>;
  branchMap?: Record<string, { locations: Array<{ start: { line: number } }> }>;
}

interface IstanbulFinalJson {
  [filePath: string]: IstanbulFileCoverage;
}

function parseIstanbulFinal(
  json: IstanbulFinalJson,
  workspaceRoot: string
): FileCoverage[] {
  const results: FileCoverage[] = [];

  for (const [rawPath, data] of Object.entries(json)) {
    const filePath = path.isAbsolute(rawPath)
      ? rawPath
      : path.join(workspaceRoot, rawPath);

    const lineHits = new Map<number, number>();

    for (const [stmtKey, hitCount] of Object.entries(data.s)) {
      const loc = data.statementMap[stmtKey];
      if (!loc) continue;
      const lineNo = loc.start.line;
      lineHits.set(lineNo, (lineHits.get(lineNo) ?? 0) + (hitCount > 0 ? 1 : 0));
    }

    const partialLines = new Set<number>();
    if (data.b && data.branchMap) {
      for (const [branchKey, counts] of Object.entries(data.b)) {
        const bm = data.branchMap[branchKey];
        if (!bm) continue;
        const allHit = counts.every((c) => c > 0);
        const noneHit = counts.every((c) => c === 0);
        if (!allHit && !noneHit) {
          for (const loc of bm.locations) {
            partialLines.add(loc.start.line);
          }
        }
      }
    }

    results.push(buildFromHitsMap(filePath, lineHits));
    const last = results[results.length - 1];
    if (last) {
      last.partiallyCovered = [...partialLines].filter(
        (l) => !last.uncoveredLines.includes(l)
      );
    }
  }

  return results;
}

/* ------------------------------------------------------------------ */
/* istanbul json-summary parser                                         */
/* ------------------------------------------------------------------ */

interface SummaryEntry {
  lines: { total: number; covered: number };
}
interface IstanbulSummaryJson {
  [filePath: string]: SummaryEntry;
}

function parseIstanbulSummary(
  json: IstanbulSummaryJson,
  workspaceRoot: string
): FileCoverage[] {
  const results: FileCoverage[] = [];

  for (const [rawPath, data] of Object.entries(json)) {
    if (rawPath === 'total') continue;
    const filePath = path.isAbsolute(rawPath)
      ? rawPath
      : path.join(workspaceRoot, rawPath);
    results.push({
      path: filePath,
      totalLines: data.lines.total,
      coveredLines: data.lines.covered,
      uncoveredLines: [],
      partiallyCovered: []
    });
  }

  return results;
}

/* ------------------------------------------------------------------ */
/* Public API                                                           */
/* ------------------------------------------------------------------ */

export class CoverageParser {
  /** Parse coverage report from common formats (lcov, json-summary, istanbul). */
  async parseLatest(workspaceRoot: string): Promise<FileCoverage[] | null> {
    // Prefer lcov — most granular (line-level).
    const lcovPath = path.join(workspaceRoot, 'coverage', 'lcov.info');
    try {
      const content = await fs.readFile(lcovPath, 'utf-8');
      return parseLcov(content, workspaceRoot);
    } catch {
      // not present — try next
    }

    // istanbul JSON final — has branch-level detail.
    const jsonFinalPath = path.join(workspaceRoot, 'coverage', 'coverage-final.json');
    try {
      const content = await fs.readFile(jsonFinalPath, 'utf-8');
      const json = JSON.parse(content) as IstanbulFinalJson;
      return parseIstanbulFinal(json, workspaceRoot);
    } catch {
      // not present or malformed — try summary
    }

    // istanbul JSON summary — line-count only, no granular line data.
    const summaryPath = path.join(workspaceRoot, 'coverage', 'coverage-summary.json');
    try {
      const content = await fs.readFile(summaryPath, 'utf-8');
      const json = JSON.parse(content) as IstanbulSummaryJson;
      return parseIstanbulSummary(json, workspaceRoot);
    } catch {
      return null;
    }
  }
}
