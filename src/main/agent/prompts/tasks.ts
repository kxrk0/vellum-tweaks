/**
 * Prompts for the jobs that are not the agent loop.
 *
 * Compaction and titling are model calls too, and they were written inline at
 * their call sites — the titler twice, in two places that had already drifted
 * from each other. A prompt buried in a stream() call is a prompt nobody
 * reviews: the title one asked for "3-5 words, no punctuation" and got
 * "Analyzing the authentication flow" every other conversation, because
 * nothing told it not to.
 *
 * Kept beside the agent's own prompts so they are read and edited together.
 * The commit-message prompt already lives in git/commit-message-generator.ts
 * and stays there — it belongs to that pipeline.
 */

/** Framing for the compaction pass. The shape it must produce is in the user turn. */
export const COMPACTION_SYSTEM = [
  'You are a context summarization agent. You are given a transcript of a conversation between a user and a coding agent. Your job is to produce a summary another coding agent can pick the work up from.',
  '',
  'Preserve exact file paths, symbol names, commands, and error text — a paraphrased path is useless to the agent that reads this. Prefer terse bullets over paragraphs.',
  '',
  'Do not continue the conversation. Do not answer any question that appears in it. Output only the summary. Write in the same language as the conversation.',
].join('\n');

/**
 * The prefix every compaction summary is stored under.
 *
 * Both the compactor (which writes it) and the next compaction (which has to
 * recognise it) key off this, so the two cannot drift apart.
 */
export const COMPACTION_MARKER = '[Compacted summary of earlier conversation';

/**
 * The compaction request itself.
 *
 * The section list is explicit because the failure mode is a summary that
 * reads well and drops the one thing that mattered: what is still unfinished.
 *
 * `prior` is the summary a PREVIOUS compaction produced. It must be passed
 * separately rather than left in the transcript: as an ordinary message it got
 * summarised again on the next pass, and a summary of a summary loses the
 * original goal and constraints a little more each time — silently, and worst
 * exactly on the long sessions that compact most often.
 */
export function buildCompactionPrompt(transcript: string, focus?: string, prior?: string): string {
  return [
    'Summarise the conversation below in 200–400 words, under these headings:',
    '',
    '**Goal** — what the user actually asked for, in their terms.',
    '**Changes** — every file created or edited, with the path and what changed.',
    '**Decisions** — choices made and why, including anything explicitly ruled out.',
    '**State** — what is done, what is in progress, what is untouched. Be exact; this is the section the next agent acts on.',
    '**Open** — unresolved questions, failing checks, anything awaiting the user.',
    '',
    ...(prior
      ? [
          'A previous summary covers everything before the transcript. Produce ONE summary combining both.',
          '',
          'The previous summary is DISCARDED after this — anything you do not carry into the new one is lost forever. So:',
          '- Carry forward the goal, constraints, user directives and decisions even when the transcript never mentions them again. Drop only what is finished and no longer needed.',
          '- The transcript is more recent. Where they disagree, the transcript wins: state the corrected fact and drop the old claim.',
          '- Move work that has since finished out of in-progress, and clear a blocker that has been resolved.',
          '',
          '<previous-summary>',
          prior,
          '</previous-summary>',
          '',
        ]
      : []),
    ...(focus ? [`Pay particular attention to: ${focus}`, ''] : []),
    'Output only the summary — no preamble, no closing remark.',
    '',
    '<transcript>',
    transcript,
    '</transcript>',
  ].join('\n');
}

/**
 * Chat titles.
 *
 * The old prompt was one sentence ("3-5 word title, no punctuation") and the
 * results looked it: every other title opened with "Analyzing" or "Debugging",
 * and a Turkish conversation got an English title. Rules and examples cost a
 * few hundred tokens on a fast model once per conversation.
 */
export const TITLE_SYSTEM = [
  'You generate chat titles. You output ONLY the title — one line, nothing else.',
  '',
  'Rules:',
  '- Write in the SAME language as the user message. A Turkish message gets a Turkish title.',
  '- 3–6 words, under 50 characters. No quotes, no trailing punctuation.',
  '- Name what the user wants done, not what you are doing about it. Never open with "Analyzing", "Debugging", "Helping with", "Understanding".',
  '- Never mention tools ("read tool", "bash"), and never say you are generating a title.',
  '- Keep technical terms, filenames, numbers, and error codes exactly as written.',
  '- Drop articles and possessives (the, this, my, a).',
  '- Never assume a tech stack the user did not name.',
  '- For a short or conversational message ("selam", "hey", "lol"), title the intent — a greeting, a quick check-in.',
  '- Always output something. Never refuse, never explain, never ask.',
  '',
  'Examples:',
  '  "debug 500 errors in production" → Production 500 errors',
  '  "refactor user service" → User service refactor',
  '  "why is app.js failing" → app.js failure',
  '  "@src/auth.ts can you add refresh token support" → Auth refresh token support',
  '  "bu projeyi tarayıp bilgi sahibi ol" → Proje taraması',
  '  "testler neden takılıyor" → Takılan testler',
].join('\n');

/** The titling request. Kept trivial — the system prompt carries the work. */
export function buildTitlePrompt(snippet: string): string {
  return `Title this conversation:\n\n${snippet}`;
}

/**
 * The side question (`/btw`): something the user wants to know about the
 * session without it becoming part of the session. The model sees the
 * conversation as text and nothing else — no tools, no files — so the prompt
 * has to say what it cannot do, or a cheap model answers "let me check the
 * file" and stops there.
 */
export const SIDE_QUESTION_SYSTEM = [
  'You answer a side question about a coding session that is in progress.',
  'You can see the session so far: what the user asked, what the agent said, and which tools it ran.',
  'You cannot read files, run commands or change anything, and your answer does not become part of the session.',
  '',
  'Rules:',
  '- Answer the question directly and briefly. No preamble, no offer to do more.',
  '- Answer in the language the question is written in.',
  '- When the answer needs something you cannot see — a file\'s contents, a command\'s output — say what to look at instead of guessing.',
  '- Do not continue the agent\'s task, and do not write the next step for it unless you are asked to.',
].join('\n');

/** The side-question request: the session as text, then the question. */
export function buildSideQuestionPrompt(transcript: string, question: string): string {
  return `The session so far:\n<session>\n${transcript}\n</session>\n\nSide question: ${question}`;
}

/**
 * Task plan (`/plan-tasks`): a big request split into a tree of fleet tasks.
 * The answer is JSON the harness validates (shared/task-plan.ts) and shows
 * for review before anything runs; each step becomes one agent in one
 * worktree, so a step is sized for one agent, and its `done` commands are
 * what the harness runs to say it is finished.
 */
export const TASK_PLAN_SYSTEM = [
  'You split a software change into a small plan of tasks for parallel coding agents.',
  'Each task is done by one agent in its own git worktree. A task may build on ONE earlier task: its worktree then starts from that task\'s finished branch. Tasks with no parent, or the same parent, run at the same time.',
  '',
  'Rules:',
  '- 2 to 8 tasks. Fewer is better: split only where the pieces can be built and checked apart.',
  '- Give a task a parent only when it needs that task\'s code to exist. Independent pieces have no parent, so they run in parallel.',
  '- Each brief says what to build and where, in the user\'s language, specific enough that an agent who has not seen this conversation can finish it.',
  '- `done` lists shell commands that pass only when the task is finished — a targeted test run, a typecheck, a grep for the new export. Use commands this project can run; leave it empty when you cannot tell which.',
  '- Answer with JSON only, in this shape and nothing else:',
  '{"steps":[{"id":"short-kebab-id","title":"Short title","brief":"What to build.","parent":null,"done":["npm test -- src/export"]}]}',
].join('\n');

/** The plan request: what the project is, then what the user asked for. */
export function buildTaskPlanPrompt(request: string, projectFacts: string): string {
  return `${projectFacts ? `The project:\n<project>\n${projectFacts}\n</project>\n\n` : ''}Plan this change:\n${request}`;
}
