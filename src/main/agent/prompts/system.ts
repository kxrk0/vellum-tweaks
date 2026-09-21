import type { ModeConfig } from '../modes';
import type { ClaudeMdLoaded, RuleEntry } from '@shared/types';
import type { ProjectDNA } from '../../dna/scanner';
import type { PromptFamilyId } from '../../providers/model-profile';
import { examplesForHints } from '../tool-examples';
import { familyContract } from './families';
import { diffAsSpec } from './base';
import * as os from 'node:os';

/**
 * Build the system prompt for a turn.
 *
 *   1. The behaviour contract, written for the model's family (families.ts)
 *   2. Mode-specific addon (Plan rules, Debug routine, Multitask split…)
 *   3. Workspace context that holds still for the session — root, platform,
 *      project instructions, memory, DNA, taste, installed skills
 *
 * Tool definitions travel in the API's `tools` field. They are NOT restated
 * here — native function calling is more reliable than a text list, and the
 * list used to be reprinted in full every turn for nothing.
 *
 * WHAT IS *NOT* HERE, AND WHY — the per-turn signals (working set, dev
 * servers, live preview, churn, core files, tool hints, path-scoped rules,
 * the file map) live in `buildVolatileContext` and ride at the END of the
 * message history instead.
 *
 * Every provider that caches does it by matching a PREFIX. A system prompt
 * that carries the working set changes on every single turn, because the
 * working set is the model's own trail through the repo — so the prefix
 * moves, and the whole prompt is re-evaluated each turn. Measured on this
 * workspace: ~4100 tokens of system + tools re-sent every turn, TTFT flat at
 * ~3.5s across a session, zero cache reads on 500 requests.
 *
 * Splitting them makes system + tools byte-identical for the life of a
 * session: Anthropic's cache breakpoints hold, OpenAI/DeepSeek automatic
 * prefix caching hits, and a remote Ollama prefill is reused instead of
 * recomputed. The volatile half still reaches the model — last, where it
 * costs one short block rather than invalidating everything above it.
 */

export interface BuildPromptArgs {
  mode: ModeConfig;
  /** Which house style to write in. Defaults to `generic` — the explicit one. */
  family?: PromptFamilyId;
  /** The model answering, named in the opening line. Session-stable: changing
   *  the model drops the agent, so this never moves inside a cached prefix. */
  modelName?: string;
  /**
   * Whether this model can send more than one tool call in a message.
   *
   * Model-stable, like `modelName`: changing the model drops the agent, so
   * this never moves inside a cached prefix.
   */
  parallelToolCalls?: boolean;
  workspaceRoot: string | undefined;
  /** Merged CLAUDE.md / AGENTS.md cascade for the current workspace. */
  claudemd?: ClaudeMdLoaded;
  /** Auto-loaded memory digest for the current workspace. */
  memoryDigest?: string;
  /** Installed skills the model may load with `run_skill`. */
  skills?: { id: string; description: string; paths?: string[] }[];
  /**
   * Agents `new_task` can dispatch. Session-stable, so it sits here rather
   * than in the volatile half — the set changes when a user edits
   * `.vellum/agents/`, not per turn.
   *
   * The CALLER decides whether to pass it: a list of agents is a lie in a
   * mode that carries no `new_task`.
   */
  agents?: { name: string; description: string; source?: 'builtin' | 'user' | 'project' }[];
  /** Auto-detected project conventions from .vellum/dna.json. */
  dna?: ProjectDNA;
  /** User-authored design taste profile — .vellum/taste.md verbatim. */
  taste?: string;
  /**
   * The project brain's MAP section, rendered as plain lines
   * (`.vellum/brain/map.md`). Belongs in the cacheable half because it is a
   * property of the repository, not of the turn: it is rebuilt on request and
   * never per-message. Capped at 500 tokens by the survey that writes it —
   * the rest of the brain is workspace text the model reaches the ordinary
   * way, and putting it here would trade a real prefix for a dubious one.
   */
  brainMap?: string;
  /** The day `brainMap` was derived, `YYYY-MM-DD`. A DATE and not an age,
   *  so it does not move the cacheable prefix every midnight. */
  brainMapGeneratedOn?: string;
  /** Which dialect execute_command runs in. Null when the shell has not been
   *  resolved yet; the line is omitted rather than guessed. */
  shell?: 'bash' | 'powershell' | null;
}

/**
 * The per-turn half of the workspace context. Rides at the end of the
 * message history so the cacheable prefix above it never moves.
 */
export interface VolatileContextArgs {
  /**
   * The project brain's claims for THIS turn: what a maintainer wrote down
   * about the files the model has touched. Volatile by construction — it is
   * selected from the working set — and bounded by the store that supplies it.
   */
  brainNotes?: { docs: string[]; scoped: string[]; pitfalls: string[] };
  /**
   * Where the names in THIS request are declared. The one signal that turns
   * "go and find it" into "it is here" — and the reason the brain exists at
   * all, rather than a directory listing that orients and then stops.
   */
  brainSymbols?: string[];
  /** Path-scoped rules currently active — changes with the files touched. */
  rules?: RuleEntry[];
  /**
   * Files this task is actually about — what the turn has read or written,
   * plus their direct dependents. When present it leads the section, and on a
   * tight context budget it REPLACES the repo-wide signals (churn, core
   * files, the map), which are orientation aids for a task that has not found
   * its footing yet.
   */
  workingSet?: string[];
  /**
   * Trim the repo-wide orientation signals. Set for models whose context is
   * better spent on the task than on a survey of the repository.
   */
  tightContext?: boolean;
  /** Local dev-server URLs sniffed from live terminal output, newest first. */
  devServers?: string[];
  /** The preview the user has open (URL + captured console errors). */
  activePreview?: { url: string | null; errors: string[] };
  /** High-churn files ("path (N changes)") from the last 90 days. */
  churn?: string[];
  /** Most-imported files ("path ← N importers") — the structural centre. */
  coreFiles?: string[];
  /** Workspace-adaptive tool reliability hints (tool-metrics store). */
  toolHints?: string[];
  /** Compact workspace map, largest directories first (prompts/file-map.ts). */
  fileMap?: string;
  /**
   * The system prompt already carries the project brain's `map.md`, so the
   * directory map is suppressed.
   *
   * They are two maps of the same thing and one is strictly better:
   *
   *   src/main/tools — 49 files · entry types.ts — Implements built-in tool…
   *   src/main/tools/ (50)
   *
   * The brain's line names the same directory and the same count, and adds the
   * entry file and what the subsystem is for. It also rides in the CACHEABLE
   * half — one request per session — while this block is billed fresh on every
   * turn and never served from a provider's prompt cache. Sending both put the
   * poorer copy in the more expensive place.
   *
   * Root files go with it: `commands.md` carries what package.json declares,
   * and CLAUDE.md reaches the prompt through its own loader.
   */
  hasProjectMap?: boolean;
  /**
   * Where this repository stands with its remote, and what is missing if a
   * push would fail. The model guessed at all of it before — it ran
   * `git remote -v` to find out whether there was one, or pushed and read the
   * error.
   */
  gitConnection?: {
    branch: string | null;
    upstream: string | null;
    ahead: number;
    behind: number;
    remotes: string[];
    login: string | null;
    /** The single blocking fact, when there is one. */
    gap: string | null;
  };
}

export function buildSystemPrompt(args: BuildPromptArgs): string {
  const { mode, family, modelName, parallelToolCalls, workspaceRoot, claudemd, memoryDigest, skills, agents, dna, taste, brainMap, brainMapGeneratedOn, shell } =
    args;
  const platform = `${os.platform()} ${os.release()}`;

  const parts: string[] = [
    ...familyContract(family ?? 'generic', modelName, parallelToolCalls !== false),
    '',
    `## Active mode: ${mode.label}`,
    '',
    mode.systemPromptAddon,
    '',
    '## Workspace',
    workspaceRoot
      ? `- Root: \`${workspaceRoot}\``
      : `- No workspace folder is open. You can still WRITE: a relative path saves into Vellum's scratch directory and the result tells the user the full path. Do that instead of printing a file's contents and asking the user to save it by hand. An absolute path outside a project (the user's Desktop, say) also works — it surfaces an approval the user must accept.`,
    `- Platform: ${platform}`,
  ];

  // The dialect, not just the OS. "win32" alone reads as cmd.exe to a model,
  // and cmd syntax in the shell it actually gets fails in ways that leave
  // litter behind: a real run typed `dir /b /s "%USERPROFILE%\.vellum" 2>nul`,
  // and under Git Bash that wrote a FILE named `nul` into the user's
  // repository, which surfaced as an uncommitted change nobody had authored
  // (user screenshot 2026-09-14).
  if (shell === 'bash') {
    parts.push(
      '- Shell: `execute_command` runs in **bash** (Git Bash on Windows). POSIX syntax — `&&`, `|`, `2>/dev/null`, forward slashes, `$VAR`. NEVER cmd.exe or PowerShell syntax: `dir`, `%VAR%`, `2>nul` and `>NUL` either fail or create a file called `nul`.'
    );
  } else if (shell === 'powershell') {
    parts.push(
      '- Shell: `execute_command` runs in **PowerShell**. Use PowerShell syntax (`Get-ChildItem`, `$env:VAR`, `2>$null`); `&&` does not chain on Windows PowerShell 5.x, so run one command at a time.'
    );
  }

  // Skills the model may pull in. Named here because the tool schema alone
  // does not say which ones exist in THIS workspace.
  if (skills && skills.length > 0) {
    parts.push('');
    parts.push('## Available skills');
    parts.push(
      'A skill is a written procedure for a kind of work. When the task in front of you ' +
        'matches one, load it with `run_skill` BEFORE you start — say which one you are ' +
        'loading and why, in one sentence — then follow it. A skill that exists and was ' +
        'not read is a procedure the person asked for and did not get.'
    );
    for (const s of skills) {
      // `paths` is the skill's own statement of what it covers. It cannot
      // filter this list — the list is in the cacheable half of the prompt and
      // must be byte-identical all session (prefix-stability.test.ts) — so it
      // is stated instead, and the model matches it against the work.
      const scope = s.paths && s.paths.length > 0 ? ` (applies to ${s.paths.join(', ')})` : '';
      parts.push(`- \`${s.id}\` — ${s.description}${scope}`);
    }
  }

  // The catalogue `new_task` dispatches from. Until 2026-09-21 nothing put it
  // in front of the model: `loadAgentDefs` was read at dispatch, by the
  // Settings tab and by the CLI bridge, so a user's own
  // `.vellum/agents/<name>.md` could only be reached by naming it in the
  // prompt. The tool's schema points at the directory and cannot say what is
  // in it.
  if (agents && agents.length > 0) {
    parts.push('');
    parts.push('## Available agents');
    parts.push(
      '`new_task` runs one of these as a child with its own context. Delegate a ' +
        'repo-wide question or a self-contained sub-task to the one that fits — it ' +
        'shares no history with you, so its prompt must carry every path, error and ' +
        'piece of context it needs.'
    );
    for (const a of agents) {
      // Where it came from is a fact about authority, not bookkeeping: one the
      // user wrote for THIS repository is their considered instruction, and a
      // built-in is only this app's default.
      const origin = a.source === 'project' || a.source === 'user'
        ? a.source === 'project'
          ? ' (defined by this project)'
          : ' (defined by you)'
        : '';
      parts.push(`- \`${a.name}\` — ${a.description}${origin}`);
    }
  }

  // Inject CLAUDE.md cascade when the workspace has any loaded fragments.
  if (claudemd && claudemd.fragments.length > 0) {
    parts.push('');
    parts.push('## Project instructions');
    parts.push('');
    parts.push('The following files contribute persistent rules and context for this project:');
    for (const fragment of claudemd.fragments) {
      parts.push('');
      parts.push(`### From \`${fragment.path}\` (${fragment.source})`);
      parts.push(fragment.body);
    }
  }

  // Inject workspace memory digest when present.
  if (memoryDigest && memoryDigest.trim().length > 0) {
    parts.push('');
    parts.push('## Project memory');
    parts.push('');
    parts.push(
      "The following are facts you've previously learned about this workspace. Use them; they take precedence over guesses."
    );
    parts.push('');
    parts.push(memoryDigest);
  }

  // Inject project DNA conventions when available.
  if (dna) {
    const deployHints: string[] = [];
    if (dna.deploy.hasGitHubActions) deployHints.push('GitHub Actions');
    if (dna.deploy.hasDockerfile) deployHints.push('Dockerfile');
    if (dna.deploy.hasVercel) deployHints.push('Vercel');
    if (dna.deploy.hasNetlify) deployHints.push('Netlify');

    parts.push('');
    parts.push('## Project DNA (auto-detected conventions)');
    parts.push('');
    parts.push(`- Language: ${dna.stack.primaryLanguage} | Framework: ${dna.stack.framework ?? '—'} | Build: ${dna.stack.buildTool ?? '—'}`);
    parts.push(`- Package manager: ${dna.stack.packageManager}`);
    parts.push(`- Naming: files ${dna.naming.files}, components ${dna.naming.components}`);
    parts.push(`- Style: ${dna.style.indent}, ${dna.style.quotes} quotes, semicolons ${dna.style.semicolons}`);
    parts.push(`- Tests: ${dna.tests.framework} (${dna.tests.location})`);
    if (deployHints.length > 0) {
      parts.push(`- Deploy: ${deployHints.join(', ')}`);
    }
    parts.push('');
    parts.push('Stay consistent with these. Match before introducing variation.');
  }

  // The project brain's map: where the subsystems are and which file each one
  // is entered through. It answers "where do I look" without a survey — the
  // question a model otherwise spends a list_files and two reads on.
  if (brainMap) {
    parts.push('');
    parts.push('## Project map (.vellum/brain/map.md)');
    parts.push('');
    parts.push(brainMap);
    parts.push('');
    parts.push(
      'Derived from the import graph, not hand-written — it says where things live, not what they do. ' +
      'Use it to narrow a search; it is not a substitute for one, and browsing it is slower than searching for the symbol you want.' +
      // Without the date this reads as present tense. It is a snapshot, and a
      // directory that appeared after it was taken is simply absent — which
      // looks identical to a directory that does not exist. The refresh that
      // runs each turn re-anchors claims about files the turn WROTE; it does
      // not notice a subsystem nobody touched.
      (brainMapGeneratedOn
        ? ` Derived on ${brainMapGeneratedOn}: anything added since is missing from it, so absence here is not evidence.`
        : '')
    );
  }

  // Design taste profile — the user's own aesthetic standards, verbatim.
  // For UI work this outranks generic taste: when iterating on visuals
  // (especially with take_screenshot feedback), converge on THIS.
  if (taste) {
    parts.push('');
    parts.push('## Design taste profile (.vellum/taste.md)');
    parts.push('');
    parts.push(taste);
    parts.push('');
    parts.push(
      "These are the user's own design standards. For any UI/visual work, follow them over generic conventions; when you screenshot a page you changed, judge it against this profile before calling it done."
    );
  }

  parts.push('');
  parts.push(...diffAsSpec());

  return parts.join('\n');
}

/**
 * The per-turn workspace signals, as one block for the end of the history.
 * Returns '' when the session has nothing to say — an empty turn should not
 * pay for an empty heading.
 */
export function buildVolatileContext(args: VolatileContextArgs): string {
  const { rules, workingSet, tightContext, devServers, activePreview, churn, coreFiles, toolHints, fileMap, hasProjectMap, gitConnection, brainNotes, brainSymbols } = args;
  // Repo-wide orientation (churn, core files, the map) earns its tokens while
  // a task is still finding its footing. Once there IS a working set, or when
  // the model's context is better spent on the task itself, it stops paying.
  const suppressRepoSignals = tightContext === true && (workingSet?.length ?? 0) > 0;

  const parts: string[] = [];

  // What this repository's maintainers already worked out, for the ground the
  // model is standing on. Leads the block: a rule that would have stopped the
  // next edit is worth more than any survey below it, and it is short.
  if (brainSymbols && brainSymbols.length > 0) {
    parts.push('## Where these are declared');
    parts.push('');
    for (const line of brainSymbols) parts.push(`- ${line}`);
    parts.push('');
    parts.push(
      'From this repository\'s own index, checked against the file. Open the line; do not search for it.'
    );
    parts.push('');
  }

  const hasNotes =
    brainNotes &&
    (brainNotes.docs.length > 0 || brainNotes.scoped.length > 0 || brainNotes.pitfalls.length > 0);
  if (brainNotes && hasNotes) {
    parts.push('## What this project already knows');
    parts.push('');
    for (const note of brainNotes.docs) parts.push(`- ${note}`);
    for (const note of brainNotes.scoped) parts.push(`- ${note}`);
    for (const note of brainNotes.pitfalls) parts.push(`- ${note}`);
    parts.push('');
    parts.push(
      // A thorough model treats a cited path as a reading list. Measured
      // 2026-09-15 on deepseek-flash: the same tasks cost 150k tokens without
      // these notes and 350-560k with them, because it opened every file each
      // claim named in order to confirm what the claim already said — 22 to 26
      // reads a task. The claims were ALREADY checked against those lines when
      // they were written, so that work is done, and saying so is the
      // difference between a memory and a to-do list.
      'Already checked against the lines they cite. Act on them; do not re-open those files to confirm them.'
    );
    parts.push('');
  }

  // Path-scoped rules — active because the files touched match their glob,
  // so the set changes as the task moves through the repo.
  if (rules && rules.length > 0) {
    parts.push('## Active rules');
    parts.push('');
    parts.push(
      "These rules apply because the files you've touched match their `paths` glob:"
    );
    for (const rule of rules) {
      parts.push('');
      parts.push(`### ${rule.name}`);
      if (rule.description) parts.push(rule.description);
      parts.push('');
      parts.push(rule.body);
    }
    parts.push('');
  }

  // Working set — the files this task has actually touched. Once the task has
  // one, it is worth more than any repo-wide survey: it is the model's own
  // trail through the codebase.
  if (workingSet && workingSet.length > 0) {
    parts.push('## Working set (this task)');
    parts.push('');
    for (const line of workingSet) parts.push(`- ${line}`);
    parts.push('');
    parts.push(
      'These are the files this task has read or changed, with what imports them. Prefer them over re-discovering the repository; re-read one before editing it again if you changed it earlier in the turn.'
    );
    parts.push('');
  }

  // Git standing — branch, upstream gap, remote, account. Three lines that
  // replace three shell calls, and name the one thing that would make a push
  // fail before the model tries it.
  if (gitConnection && gitConnection.branch) {
    parts.push('## Git');
    parts.push('');
    const gap =
      gitConnection.ahead === 0 && gitConnection.behind === 0
        ? 'in sync'
        : [
            gitConnection.ahead > 0 ? `${gitConnection.ahead} ahead` : '',
            gitConnection.behind > 0 ? `${gitConnection.behind} behind` : ''
          ]
            .filter(Boolean)
            .join(', ');
    parts.push(
      `- Branch: ${gitConnection.branch}${
        gitConnection.upstream ? ` → ${gitConnection.upstream} (${gap})` : ' (no upstream)'
      }`
    );
    if (gitConnection.remotes.length > 0) {
      parts.push(`- Remote: ${gitConnection.remotes.join(', ')}`);
    }
    if (gitConnection.login) parts.push(`- GitHub: signed in as ${gitConnection.login}`);
    if (gitConnection.gap) parts.push(`- Blocking: ${gitConnection.gap}`);
    parts.push('');
  }

  // Running dev servers — sniffed live from terminal output. Closes the
  // design loop's last gap: the model knows WHERE the app is running
  // without asking, so "fix the navbar and look at it" is one message.
  if (devServers && devServers.length > 0) {
    parts.push('## Running dev servers (detected from terminal output)');
    parts.push('');
    for (const url of devServers.slice(0, 3)) parts.push(`- ${url}`);
    parts.push('');
    parts.push(
      'After UI changes, use take_screenshot on the relevant URL to SEE the result before declaring it done. A dev server started from this session is screenshottable as it is, and so is a file:// path inside the workspace.'
    );
    parts.push('');
  }

  // Live preview — what the user actually has on screen right now, plus any
  // console errors the preview captured. Lets the model act on the running app
  // ("the preview shows X and logs Y") instead of guessing.
  if (activePreview?.url) {
    parts.push("## Live preview (open on the user's screen)");
    parts.push('');
    parts.push(`- URL: ${activePreview.url}`);
    if (activePreview.errors.length > 0) {
      parts.push(`- Console errors (${activePreview.errors.length}):`);
      for (const err of activePreview.errors.slice(0, 5)) parts.push(`  - ${err}`);
      parts.push('If the user asks about the preview or these errors, address them directly — you can see them here.');
    }
    parts.push('');
  }

  // High-churn files — defect-density proxy from git history. Risk context
  // for the agent, not a viewer feature: it changes how carefully the model
  // treats an edit, not what the user sees.
  if (!suppressRepoSignals && churn && churn.length > 0) {
    parts.push('## High-churn files (last 90 days)');
    parts.push('');
    for (const line of churn) parts.push(`- ${line}`);
    parts.push('');
    parts.push(
      'These files change most often — historically where regressions cluster. When editing one: read more of its surrounding context first, keep the diff minimal, and run verification before declaring the change done. Do not refactor them opportunistically.'
    );
    parts.push('');
  }

  // Structural centre — most-imported files from the dependency graph.
  // An Aider-style "start here" signal at a fraction of a symbol map's
  // token cost: the model orients on the load-bearing modules instead of
  // opening files alphabetically.
  if (!suppressRepoSignals && coreFiles && coreFiles.length > 0) {
    parts.push('## Core files (most imported)');
    parts.push('');
    for (const line of coreFiles) parts.push(`- ${line}`);
    parts.push('');
    parts.push(
      "These are the workspace's structural centre — shared types, utilities, services. Read the relevant one before building on top of it, and treat edits to them as high-blast-radius."
    );
    parts.push('');
  }

  // Workspace-adaptive tool hints — the measured failure texture of THIS
  // workspace, so the agent stops rediscovering flaky tools every session.
  if (toolHints && toolHints.length > 0) {
    parts.push('## Tool reliability in this workspace');
    parts.push('Measured across previous sessions here — adjust tool choice accordingly:');
    for (const h of toolHints) parts.push(`- ${h}`);
    // Naming a better tool helps a model that already knows the shapes. A tool
    // usually fails because the SHAPE was wrong, so show the working one — but
    // only for the tools actually failing, so this costs nothing in a healthy
    // workspace.
    const examples = examplesForHints(toolHints);
    if (examples.length > 0) {
      parts.push('');
      for (const ex of examples) {
        parts.push(ex);
        parts.push('');
      }
    }
    parts.push('');
  }

  // Compact workspace map — grounds file paths so the model doesn't guess or
  // burn a discovery call on every fresh task.
  if (fileMap && !suppressRepoSignals && !hasProjectMap) {
    parts.push('## Workspace map');
    parts.push('');
    parts.push(fileMap);
    parts.push('');
    parts.push(
      'Ground file paths in this map instead of guessing. It lists directories, not every file — use list_files/search_files when you need precision.'
    );
    parts.push('');
  }

  if (parts.length === 0) return '';

  return [
    '<workspace-context>',
    'Current state of the workspace. Refreshed every turn — it describes NOW,',
    'not a message the user sent. Do not reply to it; use it.',
    '',
    ...parts,
    '</workspace-context>',
  ].join('\n').trimEnd();
}
