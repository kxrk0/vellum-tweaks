/**
 * Webview-side mirror of types from the extension host. These have to
 * stay in sync with src/core/modes.ts and src/providers/types.ts. We
 * keep them duplicated rather than importing because the webview has
 * no node_modules access to extension-host code.
 */

export type ModeId =
  | 'ask'
  | 'plan'
  | 'debug'
  | 'multitask'
  | 'agent'
  | 'architect'
  | 'reviewer'
  | 'tester'
  | 'investigator'
  | 'implementer'
  | 'slow'
  | 'story';

export type ProviderId =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'ollama';

export type AgentEvent =
  | { type: 'turn-started' }
  | { type: 'message-start' }
  | { type: 'text-delta'; text: string }
  | { type: 'thinking-delta'; text: string }
  | { type: 'tool-use-start'; id: string; name: string }
  | { type: 'tool-input-delta'; id: string; partialJson: string }
  | { type: 'tool-use-stop'; id: string; finalInput: Record<string, unknown> }
  | {
      type: 'tool-execute-start';
      id: string;
      name: string;
      input: Record<string, unknown>;
    }
  | {
      type: 'tool-execute-end';
      id: string;
      name: string;
      result: string;
      isError: boolean;
    }
  | { type: 'turn-end'; stopReason: string }
  | { type: 'error'; message: string }
  | { type: 'aborted' };

export type ModeGroup = 'core' | 'persona' | 'tone';

export interface ModeMeta {
  id: ModeId;
  label: string;
  icon: string;
  tagline: string;
  group: ModeGroup;
}

export const MODES: ModeMeta[] = [
  // Core
  { id: 'agent',       label: 'Agent',       icon: 'Infinity',      tagline: 'Full autonomy — all tools',            group: 'core' },
  { id: 'plan',        label: 'Plan',         icon: 'ListTodo',      tagline: 'Explore + plan, await approval',       group: 'core' },
  { id: 'debug',       label: 'Debug',        icon: 'Bug',           tagline: 'Hypothesise → instrument → fix',       group: 'core' },
  { id: 'multitask',   label: 'Multitask',    icon: 'LayoutGrid',    tagline: 'Parallel subagents',                   group: 'core' },
  { id: 'ask',         label: 'Ask',          icon: 'MessageCircle', tagline: 'Read-only Q&A',                        group: 'core' },
  // Personas
  { id: 'architect',   label: 'Architect',    icon: 'Compass',       tagline: 'Investigate + design, no writes',      group: 'persona' },
  { id: 'reviewer',    label: 'Reviewer',     icon: 'Eye',           tagline: 'Read-only audit: bugs, design, security', group: 'persona' },
  { id: 'tester',      label: 'Tester',       icon: 'FlaskConical',  tagline: 'Write tests only — no production edits', group: 'persona' },
  { id: 'investigator',label: 'Investigator', icon: 'Search',        tagline: 'Hypothesise → instrument → root cause', group: 'persona' },
  { id: 'implementer', label: 'Implementer',  icon: 'Wrench',        tagline: 'Precise execution of a given spec',    group: 'persona' },
  // Tone
  { id: 'slow',        label: 'Slow',         icon: 'Hourglass',     tagline: 'Deliberate reflection before every move', group: 'tone' },
  { id: 'story',       label: 'Story',        icon: 'Feather',       tagline: 'Editorial prose — work as a notebook', group: 'tone' }
];
