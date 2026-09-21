import * as path from 'node:path';
import { sanitizeToolName } from './tool-name';
import type { Tool, ToolContext, ToolResult } from './types';
import type { PluginToolContribution } from '@shared/types';
import { runPluginScript } from '../plugins/script-runner';
import { commandToolOutcome } from './command-tool-result';

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const HARD_TIMEOUT_CAP_MS = 30 * 60 * 1000;
const OUTPUT_CHAR_CAP = 32_768;

/** Characters allowed in a substituted value without escaping. Conservative
 *  set that works across both POSIX shells and PowerShell. Anything outside
 *  this set fails the call rather than escaping — declarative plugins
 *  should not be silently quoting user-controlled input. */
const SAFE_VALUE = /^[A-Za-z0-9._:/-]*$/;

/** Tokens of the form {{name}} we'll substitute. Restricted to identifier
 *  characters so a template can't accidentally match longer braces. */
const TEMPLATE_TOKEN = /\{\{([a-zA-Z_][a-zA-Z0-9_]*)\}\}/g;

/**
 * Convert one PluginToolContribution into a Vellum Tool. The execute()
 * function:
 *   1. Iterates `{{varname}}` tokens in the command template
 *   2. Pulls each var from the input object, validates against SAFE_VALUE
 *   3. Substitutes (or returns isError if any value contains unsafe chars
 *      or is missing)
 *   4. Runs the resulting command via ctx.terminal.run with the plugin's
 *      timeout (capped at HARD_TIMEOUT_CAP_MS)
 *
 * Failures, timeouts, missing inputs all surface as structured tool
 * errors so the agent can recover.
 */
export function buildPluginTool(contribution: PluginToolContribution): Tool {
  const capability = contribution.capability ?? 'execute';
  const timeoutMs = Math.min(
    contribution.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    HARD_TIMEOUT_CAP_MS
  );

  // Default schema is no-args; declared schema is normalised to the
  // ToolDefinition shape (always object-typed with a properties map).
  const declared = contribution.input_schema ?? null;
  const declaredProps =
    declared && typeof declared['properties'] === 'object' && declared['properties'] !== null
      ? (declared['properties'] as Record<string, unknown>)
      : {};
  const declaredRequired = Array.isArray(declared?.['required'])
    ? (declared!['required'] as string[])
    : undefined;
  const inputSchema = {
    type: 'object' as const,
    properties: declaredProps,
    ...(declaredRequired ? { required: declaredRequired } : {}),
  };

  return {
    capability,
    destructive: false,
    definition: {
      // A manifest is written by someone else and `my.plugin.tool` is a
      // natural id to choose; providers reject the dots, and they reject the
      // whole request, not just that tool.
      name: sanitizeToolName(contribution.id),
      description: `${contribution.description}  [plugin: ${contribution.pluginId}]`,
      input_schema: inputSchema,
    },
    async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
      const root = ctx.workspace.getRoot();
      if (!root) {
        return { content: `${contribution.id}: no workspace folder open.`, isError: true };
      }

      // v2 path — script binding takes precedence when both are somehow
      // present (host validator already rejects both-set, but belt + braces).
      if (contribution.script) {
        const scriptPath = path.resolve(contribution.rootDir, contribution.script);
        const r = await runPluginScript(scriptPath, input, timeoutMs, ctx.signal);
        return {
          content: cap(r.content, OUTPUT_CHAR_CAP),
          ...(r.isError ? { isError: true as const } : {}),
        };
      }

      // v1.5/v1.6 path — shell template.
      if (!contribution.command) {
        return {
          content: `${contribution.id}: tool def has neither command nor script.`,
          isError: true,
        };
      }

      let cmd: string;
      try {
        cmd = renderCommand(contribution.command, input, contribution.rootDir);
      } catch (err) {
        return {
          content: `${contribution.id}: ${err instanceof Error ? err.message : String(err)}`,
          isError: true,
        };
      }

      const result = await ctx.terminal.run(cmd, root, {
        signal: ctx.signal,
        timeoutMs,
      });

      // Shared with the skill-tool builder, which is the same idea with a
      // second implementation — see `tools/command-tool-result.ts`, which
      // carries the reasoning this block used to hold and the measurement of
      // what the two copies cost while only this one had the head line.
      return commandToolOutcome({
        name: contribution.id,
        command: cmd,
        code: result.code,
        timedOut: result.timedOut,
        timeoutMs,
        output: result.output,
        body: cap(result.output, OUTPUT_CHAR_CAP),
      });
    },
  };
}



/** Reserved template variables resolved from host state, never from the
 *  caller's input. These bypass SAFE_VALUE because the host controls the
 *  value (e.g. an absolute path on the user's machine). */
function buildReservedVars(rootDir: string): Record<string, string> {
  return {
    plugin_root: rootDir,
  };
}

function renderCommand(
  template: string,
  input: Record<string, unknown>,
  rootDir: string
): string {
  const reserved = buildReservedVars(rootDir);

  // First pass: enumerate referenced names; reserved tokens skip the
  // SAFE_VALUE check (host-controlled). User-controlled tokens fail
  // fast on unsafe characters.
  const referenced = new Set<string>();
  for (const m of template.matchAll(TEMPLATE_TOKEN)) {
    referenced.add(m[1]!);
  }

  for (const name of referenced) {
    if (name in reserved) continue;
    const raw = input[name];
    if (raw === undefined || raw === null) {
      throw new Error(`missing required template variable "${name}"`);
    }
    const value = typeof raw === 'string' ? raw : String(raw);
    if (!SAFE_VALUE.test(value)) {
      throw new Error(
        `template variable "${name}" contains characters outside the safe set [A-Za-z0-9._:/-]`
      );
    }
  }

  return template.replace(TEMPLATE_TOKEN, (_, name: string) => {
    if (name in reserved) return reserved[name]!;
    const raw = input[name];
    return typeof raw === 'string' ? raw : String(raw);
  });
}

function cap(s: string, max: number): string {
  if (!s) return s;
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n... (truncated; ${s.length - max} more chars)`;
}
