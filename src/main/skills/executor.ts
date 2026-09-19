/**
 * SkillExecutor — runs a resolved skill prompt either inline (via the
 * current agent's rich-message path) or in an isolated subagent when
 * the skill's frontmatter declares `context: fork`.
 */

import type { SkillLoader } from './loader';
import type { Agent } from '../agent/agent';
import type { SubagentManager } from '../agent/subagent-manager';

export class SkillExecutor {
  constructor(
    private loader: SkillLoader,
    private agent: () => Agent,
    private subagentManager: SubagentManager
  ) {}

  /**
   * Execute a skill by id with the provided named/positional args.
   *
   * - `context: fork` → dispatches to SubagentManager and returns the result.
   * - default         → injects the resolved prompt as a rich user message
   *                     into the live agent and waits for turn completion.
   */
  async execute(skillId: string, args: Record<string, string>): Promise<string> {
    const skill = this.loader.get(skillId);
    if (!skill) throw new Error(`Skill not found: ${skillId}`);

    const prompt = await this.loader.resolve(skillId, args);

    if (skill.frontmatter.context === 'fork') {
      // `message` is the report on success and the reason on failure — either
      // way it is what the caller of the skill reads.
      return (await this.subagentManager.dispatch('general-purpose', prompt)).message;
    }

    // Inline execution — send as a rich user message to the live agent.
    // sendRichMessage drives the full agentic loop; we return a placeholder
    // because the streaming output is already routed through AgentEvent
    // broadcasts to the renderer.
    await this.agent().sendRichMessage([{ type: 'text', text: prompt }]);
    return '';
  }
}
