import type { Tool } from './types';

/**
 * execute_command — run a shell command via the PTY terminal manager so
 * its output is visible live in the renderer's terminal pane. Captures
 * the full output and returns it as the tool result. Output is capped at
 * 256 KB by the terminal manager; non-zero exit codes are flagged as
 * errors so the model can attempt recovery.
 */
export const executeCommandTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'execute_command',
    description:
      'Run a shell command in the workspace root and return its combined output. Output is capped at 256 KB. The command runs through the live terminal pane so you can see output as it streams. For long-running processes the agent should ask the user to run them manually.',
    input_schema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Full shell command, including args.' },
        cwd: {
          type: 'string',
          description: 'Optional working directory; defaults to workspace root.'
        }
      },
      required: ['command']
    }
  },
  async execute(input, ctx) {
    const command = String(input['command']);
    const cwd =
      (input['cwd'] as string | undefined) ||
      ctx.workspace.getRoot() ||
      process.cwd();

    const { code, output, timedOut } = await ctx.terminal.run(command, cwd, {
      signal: ctx.signal,
      timeoutMs: 10 * 60 * 1000,
    });

    if (timedOut) {
      return {
        content: `Command timed out after 10 minutes and was killed.\n\n${output || '(no output)'}`,
        isError: true,
      };
    }
    if (code !== 0 && code !== null) {
      return {
        content:
          `Command exited with code ${code}.\n\n${output || '(no output)'}\n\n` +
          `Next: inspect the output above; fix the cause and retry, or call ask_followup_question if you need user input.`,
        isError: true,
      };
    }

    return { content: output || '(no output)' };
  }
};
