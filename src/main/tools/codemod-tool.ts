/**
 * codemod_run tool — Phase 27B.
 *
 * Regex-based codemod over the workspace.  Always previews first;
 * the agent must confirm before applying (destructive: true triggers
 * diff approval flow).
 */

import type { Tool, ToolContext } from './types';
import { CodemodRunner, type CodemodRule } from '../codemod/runner';

export const codemodRunTool: Tool = {
  definition: {
    name: 'codemod_run',
    description:
      'Preview or apply a regex-based codemod across the workspace. ' +
      'When mode is "preview", returns a list of affected files and per-line before/after. ' +
      'When mode is "apply", writes the changes to disk. ' +
      'Always preview first — apply is destructive.',
    input_schema: {
      type: 'object',
      properties: {
        rule: {
          type: 'object',
          description: 'The codemod rule to apply.',
          properties: {
            id:          { type: 'string', description: 'Stable rule identifier.' },
            name:        { type: 'string', description: 'Human-readable rule name.' },
            pattern:     { type: 'string', description: 'RegExp source string.' },
            flags:       { type: 'string', description: 'RegExp flags (e.g. "gm", "gi"). "g" is always added.' },
            replacement: { type: 'string', description: 'Replacement string. May include $1, $2 back-references.' },
            scope:       { type: 'string', description: 'Glob restricting which files to process (e.g. "src/**/*.ts").' }
          },
          required: ['id', 'name', 'pattern', 'flags', 'replacement', 'scope']
        },
        mode: {
          type: 'string',
          enum: ['preview', 'apply'],
          description: '"preview" returns matches only; "apply" writes changes to disk.'
        }
      },
      required: ['rule', 'mode']
    }
  },
  capability: 'execute',
  destructive: true,

  async execute(input: Record<string, unknown>, ctx: ToolContext) {
    const workspaceRoot = ctx.workspace.getRoot();
    if (!workspaceRoot) {
      return { content: 'No workspace is open.', isError: true };
    }

    const ruleRaw = input['rule'] as Record<string, unknown> | undefined;
    if (!ruleRaw) {
      return { content: 'Missing required "rule" argument.', isError: true };
    }

    const rule: CodemodRule = {
      id:          String(ruleRaw['id'] ?? 'unnamed'),
      name:        String(ruleRaw['name'] ?? 'Unnamed codemod'),
      pattern:     String(ruleRaw['pattern'] ?? ''),
      flags:       String(ruleRaw['flags'] ?? 'g'),
      replacement: String(ruleRaw['replacement'] ?? ''),
      scope:       String(ruleRaw['scope'] ?? '**/*')
    };

    if (!rule.pattern) {
      return { content: 'Rule "pattern" must be non-empty.', isError: true };
    }

    // Validate the regex before running.
    try {
      new RegExp(rule.pattern, rule.flags);
    } catch (e) {
      return {
        content: `Invalid regex pattern: ${String(e)}`,
        isError: true
      };
    }

    const runner = new CodemodRunner(ctx.workspace);
    const mode = String(input['mode'] ?? 'preview');

    if (mode === 'preview') {
      const previews = await runner.preview(rule, workspaceRoot);
      if (previews.length === 0) {
        return { content: `No matches found for pattern /${rule.pattern}/${rule.flags} in scope "${rule.scope}".` };
      }
      const lines: string[] = [
        `# Codemod preview — ${rule.name}`,
        `Pattern: \`${rule.pattern}\`  Replacement: \`${rule.replacement}\`  Scope: \`${rule.scope}\``,
        ''
      ];
      for (const file of previews) {
        lines.push(`## ${file.path} (${file.matches.length} match${file.matches.length !== 1 ? 'es' : ''})`);
        for (const m of file.matches) {
          lines.push(`  Line ${m.line}:`);
          lines.push(`  - ${m.before}`);
          lines.push(`  + ${m.after}`);
        }
        lines.push('');
      }
      lines.push(`Total: ${previews.reduce((s, f) => s + f.matches.length, 0)} replacements across ${previews.length} files.`);
      lines.push('');
      lines.push('Run with mode: "apply" to write changes.');
      return { content: lines.join('\n') };
    }

    if (mode === 'apply') {
      const result = await runner.apply(rule, workspaceRoot);
      const lines = [
        `# Codemod applied — ${rule.name}`,
        `Pattern: \`${rule.pattern}\`  Replacement: \`${rule.replacement}\`  Scope: \`${rule.scope}\``,
        '',
        `${result.filesChanged} file${result.filesChanged !== 1 ? 's' : ''} changed, ` +
        `${result.replacements} replacement${result.replacements !== 1 ? 's' : ''} made.`
      ];
      return { content: lines.join('\n') };
    }

    return { content: `Unknown mode "${mode}". Use "preview" or "apply".`, isError: true };
  }
};
