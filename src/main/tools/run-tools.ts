import type { Tool } from './types';
import type { ToolDisplay } from '@shared/types';

type DiagnosticsDisplay = Extract<ToolDisplay, { kind: 'diagnostics' }>;

/**
 * run_tsc — run TypeScript compiler in noEmit mode and return parsed errors.
 * Non-zero exit is expected when type errors exist; that is NOT an isError.
 * Only a spawn failure or terminal being unavailable is flagged as isError.
 */
export const runTscTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'run_tsc',
    description:
      'Run `npx tsc --noEmit --pretty false` in the workspace root and return up to 50 type errors as formatted markdown. Non-zero exit due to type errors is normal — only spawn failures are reported as errors.',
    input_schema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Optional path filter — only errors whose file path contains this string are returned.'
        }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    if (!ctx.terminal) return { content: 'Terminal service unavailable.', isError: true };

    const cwd = ctx.workspace.getRoot() ?? process.cwd();
    const pathFilter = (input['path'] as string | undefined) ?? '';

    let output: string;
    try {
      const result = await ctx.terminal.run('npx tsc --noEmit --pretty false', cwd, {
        signal: ctx.signal,
        timeoutMs: 5 * 60 * 1000,
      });
      if (result.timedOut) {
        return {
          content: 'tsc timed out after 5 minutes. The workspace may be too large or have a project-references cycle.',
          isError: true,
        };
      }
      output = result.output;
    } catch (err) {
      return {
        content: `tsc spawn failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }

    // Lines matching: src/foo.ts(10,5): error TS2304: Cannot find name 'x'.
    const errorRe = /^(.+?)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)$/;
    const errors: string[] = [];
    const rows: DiagnosticsDisplay['rows'] = [];

    for (const line of output.split(/\r?\n/)) {
      const m = errorRe.exec(line.trim());
      if (!m) continue;
      const [, file = '', lineNo = '0', col = '0', severity = 'error', code = '', message = ''] = m;
      if (pathFilter && !file.includes(pathFilter)) continue;
      errors.push(`**${file}** (${lineNo}:${col}) \`${code}\` ${severity}: ${message}`);
      rows.push({
        file,
        line: Number(lineNo),
        col: Number(col),
        severity: severity === 'warning' ? 'warning' : 'error',
        message,
        code
      });
      if (errors.length >= 50) break;
    }

    if (errors.length === 0) {
      const msg = output.trim() ? `tsc output (no parseable errors):\n\n${output.trim()}` : 'No type errors found.';
      return { content: msg + '\n\nNext: types are clean — proceed.' };
    }

    const truncated = errors.length === 50;
    const header = truncated ? '### TypeScript Errors (first 50)\n\n' : `### TypeScript Errors (${errors.length})\n\n`;
    return {
      content: header + errors.join('\n') + '\n\nNext: read_file each reported location and fix the type. Re-run run_tsc after the fix.',
      display: { kind: 'diagnostics', source: 'tsc', rows, ...(truncated ? { truncated } : {}) }
    };
  }
};

/**
 * run_eslint — run ESLint with JSON formatter and return up to 50 findings.
 * Same semantics as run_tsc: lint findings are not isError; spawn failure is.
 */
export const runEslintTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'run_eslint',
    description:
      'Run `npx eslint --format json` on specified paths (or `.` if none given) and return up to 50 lint findings as formatted text.',
    input_schema: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Paths to lint. Defaults to `.` (workspace root).'
        }
      },
      required: []
    }
  },
  async execute(input, ctx) {
    if (!ctx.terminal) return { content: 'Terminal service unavailable.', isError: true };

    const cwd = ctx.workspace.getRoot() ?? process.cwd();
    const paths = Array.isArray(input['paths']) ? (input['paths'] as string[]) : [];
    const targets = paths.length > 0 ? paths.join(' ') : '.';
    const command = `npx eslint --format json ${targets}`;

    let output: string;
    try {
      const result = await ctx.terminal.run(command, cwd, {
        signal: ctx.signal,
        timeoutMs: 3 * 60 * 1000,
      });
      if (result.timedOut) {
        return {
          content: 'eslint timed out after 3 minutes. Consider narrowing the `paths` argument.',
          isError: true,
        };
      }
      output = result.output;
    } catch (err) {
      return {
        content: `eslint spawn failed: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }

    // ESLint --format json can be preceded by prefix lines that themselves
    // contain '[' (e.g. a deprecation warning `(node:1) [DEP0040] …`). Scan for
    // the real JSON array instead of grabbing the first '['.
    const parsed = extractEslintJson(output);
    if (!parsed) {
      return {
        content: output.trim() ? `eslint output (no JSON found):\n\n${output.slice(0, 2000)}` : 'No lint output.',
        isError: false
      };
    }

    const findings: string[] = [];
    const rows: DiagnosticsDisplay['rows'] = [];
    outer: for (const fileResult of parsed) {
      for (const msg of fileResult.messages) {
        const severity = msg.severity === 2 ? 'error' : 'warn';
        const rule = msg.ruleId ?? 'unknown';
        findings.push(`${fileResult.filePath}:${msg.line}:${msg.column}  ${severity}  ${msg.message}  (${rule})`);
        rows.push({
          file: fileResult.filePath,
          line: msg.line,
          col: msg.column,
          severity: msg.severity === 2 ? 'error' : 'warning',
          message: msg.message,
          ...(msg.ruleId ? { code: msg.ruleId } : {})
        });
        if (findings.length >= 50) break outer;
      }
    }

    if (findings.length === 0) return { content: 'No lint findings.' };

    const truncated = findings.length === 50;
    const header = truncated ? '### ESLint Findings (first 50)\n\n' : `### ESLint Findings (${findings.length})\n\n`;
    return {
      content: header + '```\n' + findings.join('\n') + '\n```',
      display: { kind: 'diagnostics', source: 'eslint', rows, ...(truncated ? { truncated } : {}) }
    };
  }
};

// Minimal shape for ESLint JSON output — only fields we actually use.
interface EslintMessage {
  line: number;
  column: number;
  severity: number;
  message: string;
  ruleId: string | null;
}

interface EslintFileResult {
  filePath: string;
  messages: EslintMessage[];
}

/**
 * Extract ESLint's `--format json` array from raw terminal output. ESLint, npx,
 * and node can emit prefix text whose own '[' (e.g. a deprecation warning
 * `(node:1) [DEP0040] …`) is NOT the JSON — the old `indexOf('[')` grabbed it
 * and JSON.parse failed, so a perfectly clean lint run reported "JSON parse
 * failed". Scan each '[' and return the first that parses into an array; the
 * real JSON is followed only by whitespace, so slicing from its '[' parses,
 * while a prefix '[' leaves trailing garbage that throws.
 */
export function extractEslintJson(output: string): EslintFileResult[] | null {
  for (let i = output.indexOf('['); i !== -1; i = output.indexOf('[', i + 1)) {
    try {
      const parsed: unknown = JSON.parse(output.slice(i));
      if (Array.isArray(parsed)) return parsed as EslintFileResult[];
    } catch {
      // This '[' isn't the JSON start — try the next one.
    }
  }
  return null;
}
