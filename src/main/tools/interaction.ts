import type { Tool } from './types';

/**
 * ask_followup_question — when the model is genuinely blocked and needs
 * user input. The agent core treats this specially: it pauses execution,
 * surfaces the question to the webview as an inline prompt with options,
 * and waits for the user's reply before sending the next turn.
 *
 * We define it as a tool (rather than a special channel) so the model's
 * native function-calling can decide when to use it.
 */
export const askFollowupQuestionTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'ask_followup_question',
    description:
      "Ask the user a clarifying question when you can't proceed without their input. Provide 2–4 short suggested answers when possible — the user can pick or write their own.",
    input_schema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'The question, in the user\'s language.' },
        suggestions: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional 2–4 short answer suggestions.'
        }
      },
      required: ['question']
    }
  },
  async execute() {
    // Real handling happens in the agent core — this stub is never
    // actually invoked because the loop intercepts ask_followup_question
    // before reaching the registry's execute path.
    return { content: '(handled by agent core)' };
  }
};

/**
 * attempt_completion — the model's signal that the task is done. Carries
 * a final summary; agent core marks the session complete and shows a
 * "What's next?" prompt. The model SHOULD call this exactly once at
 * the end of a successful task.
 */
export const attemptCompletionTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'attempt_completion',
    description:
      'Signal that the task is complete. Provide a one-paragraph result summarising what changed and any user follow-ups (e.g. "run npm test"). Call this exactly once at the end.',
    input_schema: {
      type: 'object',
      properties: {
        result: { type: 'string', description: 'Final summary in the user\'s language.' },
        command_to_run: {
          type: 'string',
          description: 'Optional follow-up command the user should run, e.g. "npm test".'
        }
      },
      required: ['result']
    }
  },
  async execute() {
    return { content: '(handled by agent core)' };
  }
};
