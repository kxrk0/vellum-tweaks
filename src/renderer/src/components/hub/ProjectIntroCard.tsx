/**
 * ProjectIntroCard — DNA-driven welcome card shown above ConnectorCards
 * on the Hub welcome state. Surfaces what Vellum already knows about
 * the workspace (stack from DNA scanner, presence of CLAUDE.md and
 * .vellum/agents, the last commit) plus 3 "you could…" starter prompts
 * the user can click to drop into the chat input.
 *
 * Hidden when: no workspace is open, OR no DNA scan has happened yet
 * (the empty state would just say "we know nothing" — not useful).
 */

import { useEffect, useMemo, useState } from 'react';
import { Layers, FileCode, BookOpen, GitBranch, Sparkles } from 'lucide-react';
import { useChat } from '@/stores/chat';
import type { ProjectDNA } from '@shared/types';

interface IntroSuggestion {
  label: string;
  prompt: string;
}

/** Build context-aware starter prompts from the DNA + presence signals. */
function buildSuggestions(args: {
  dna: ProjectDNA | null;
  hasClaudeMd: boolean;
  agentProfileNames: string[];
}): IntroSuggestion[] {
  const { dna, hasClaudeMd, agentProfileNames } = args;
  const out: IntroSuggestion[] = [];

  // 1. Quick orientation tour — always offered.
  out.push({
    label: 'Give me a tour of this project',
    prompt:
      'Read the top-level structure (package.json, README, the entry files for the main + renderer), then give me a one-screen orientation: what this project is, what stack it uses, where the entry points live, and what looks newest in git.',
  });

  // 2. Stack-specific suggestion driven by DNA.
  if (dna?.stack.framework) {
    const fw = dna.stack.framework;
    if (/react|vue|svelte|solid/i.test(fw)) {
      out.push({
        label: `Add a new ${fw} component`,
        prompt: `Scaffold a new ${fw} component with the project's existing conventions (file location, naming, styling). Ask me what it should do and one example use site, then build it and stub a test.`,
      });
    } else if (/express|fastify|nest|koa|hono/i.test(fw)) {
      out.push({
        label: 'Add a new route handler',
        prompt: `Add a new ${fw} route handler with this project's conventions (file location, validation, error format). Ask me the path + method + payload, then build it.`,
      });
    } else {
      out.push({
        label: `Show me how ${fw} is wired here`,
        prompt: `Walk me through how ${fw} is set up in this project — entry point, config, conventions worth knowing, and any project-specific quirks I should respect.`,
      });
    }
  } else if (dna) {
    out.push({
      label: `Help me understand the ${dna.stack.primaryLanguage} setup`,
      prompt: `Trace the build + test pipeline for this ${dna.stack.primaryLanguage} project: how to run, how tests are organised, what the typical edit-test loop looks like.`,
    });
  }

  // 3. Concrete starter if there are recent fix commits — likely a debug entry.
  if (dna && dna.recentPatterns.fixCommitsCount >= 3) {
    out.push({
      label: 'Find recent regressions worth fixing',
      prompt: `Look at the recent fix commits in this repo (last 30 days). Spot any patterns — recurring file, recurring symptom — and propose one concrete next bug worth tackling, with file:line references.`,
    });
  } else if (agentProfileNames.length > 0) {
    out.push({
      label: `Use the ${agentProfileNames[0]} agent`,
      prompt: `Dispatch the \`${agentProfileNames[0]}\` agent on this codebase. Tell me what it found.`,
    });
  } else if (hasClaudeMd) {
    out.push({
      label: 'Refresh the CLAUDE.md notes',
      prompt: 'Read CLAUDE.md, audit it against the current state of the codebase, and propose updates where it has drifted. Show me a diff before applying.',
    });
  } else {
    out.push({
      label: 'Generate a CLAUDE.md',
      prompt:
        'Scan the project, then write a CLAUDE.md that captures what an AI assistant should know to work productively here: layout, build/test commands, conventions, gotchas. Show me a diff before applying.',
    });
  }

  return out.slice(0, 3);
}

function formatPackageManager(pm: ProjectDNA['stack']['packageManager']): string {
  return pm;
}

export function ProjectIntroCard() {
  const workspaceRoot = useChat((s) => s.workspaceRoot);
  const [dna, setDna] = useState<ProjectDNA | null>(null);
  const [hasClaudeMd, setHasClaudeMd] = useState(false);
  const [agentProfileNames, setAgentProfileNames] = useState<string[]>([]);

  // Pull DNA + CLAUDE.md + agent profiles. Each is independent — render as
  // soon as DNA is available, fill in the rest as they resolve.
  useEffect(() => {
    if (!workspaceRoot) {
      setDna(null);
      setHasClaudeMd(false);
      setAgentProfileNames([]);
      return;
    }
    let cancelled = false;

    void window.api.dna
      ?.get?.()
      .then((d) => {
        if (!cancelled) setDna(d ?? null);
      })
      .catch(() => undefined);

    void window.api.claudemd
      ?.getLoaded?.()
      .then((loaded) => {
        if (!cancelled) setHasClaudeMd(!!loaded && loaded.fragments.length > 0);
      })
      .catch(() => undefined);

    void window.api.agents
      ?.list?.()
      .then((defs) => {
        if (cancelled) return;
        // Only show non-builtin profiles in suggestions — they're the
        // user's custom ones, more interesting than "agent" / "explore".
        setAgentProfileNames(defs.filter((d) => d.source !== 'builtin').map((d) => d.name));
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [workspaceRoot]);

  const suggestions = useMemo(
    () => buildSuggestions({ dna, hasClaudeMd, agentProfileNames }),
    [dna, hasClaudeMd, agentProfileNames]
  );

  if (!workspaceRoot || !dna) return null;

  const fillInput = (text: string): void => {
    window.dispatchEvent(new CustomEvent('vlm:fill-chat-input', { detail: { text } }));
  };

  return (
    <section className="vlm-hub-intro-card" aria-label="Project orientation">
      {/* Detected stack pills */}
      <div className="vlm-hub-intro-pills">
        <span className="vlm-hub-intro-pill">
          <FileCode className="h-3 w-3" strokeWidth={1.7} />
          {dna.stack.primaryLanguage}
          {dna.stack.framework && (
            <>
              <span className="vlm-hub-intro-pill-sep">·</span>
              {dna.stack.framework}
            </>
          )}
        </span>
        {dna.stack.buildTool && (
          <span className="vlm-hub-intro-pill">
            <Layers className="h-3 w-3" strokeWidth={1.7} />
            {dna.stack.buildTool}
          </span>
        )}
        <span className="vlm-hub-intro-pill">
          <GitBranch className="h-3 w-3" strokeWidth={1.7} />
          {formatPackageManager(dna.stack.packageManager)}
        </span>
        {hasClaudeMd && (
          <span className="vlm-hub-intro-pill" title="CLAUDE.md is loaded into every system prompt">
            <BookOpen className="h-3 w-3" strokeWidth={1.7} />
            CLAUDE.md
          </span>
        )}
        {agentProfileNames.length > 0 && (
          <span
            className="vlm-hub-intro-pill"
            title={`Custom agent profiles: ${agentProfileNames.join(', ')}`}
          >
            <Sparkles className="h-3 w-3" strokeWidth={1.7} />
            {agentProfileNames.length} agent{agentProfileNames.length === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {/* Starter prompts */}
      <ul className="vlm-hub-intro-suggestions" role="list">
        {suggestions.map((s) => (
          <li key={s.label}>
            <button
              type="button"
              className="vlm-hub-intro-suggestion"
              onClick={() => fillInput(s.prompt)}
              title={s.prompt}
            >
              {s.label}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
