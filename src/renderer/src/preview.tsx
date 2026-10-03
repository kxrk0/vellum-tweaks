import { Profiler, useEffect, type ProfilerOnRenderCallback } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/globals.css';
import { useUpdater } from './stores/updater';
import { UpdateCard } from './components/updater/UpdateCard';
import { ModelPicker } from './components/ModelPicker';
import { AssistantMessage, UserMessage } from './components/MessageBubble';
import { demoUserTurn, demoAssistantTurn, demoToolCalls, demoConversation } from './preview-scenes';
import { useChat } from './stores/chat';
import { ChatTimeline } from './components/ChatTimeline';
import { RailEditorPane } from './components/hub/RailEditorPane';
import { useEditorTabs } from './stores/editor-tabs';
import { MarkdownCodeBlock } from './components/chat/MarkdownCodeBlock';
import { SideAnswerDock } from './components/chat/SideAnswerDock';
import { useSideQuestion } from './stores/side-question';
import { GitHubRepoOverlay } from './components/hub/GitHubRepoOverlay';
import { QuickFileOverlay } from './components/overlays/QuickFileOverlay';
import { CommandPaletteOverlay } from './components/CommandPaletteOverlay';
import { AutomationsOverlay } from './components/overlays/AutomationsOverlay';
import { registerBuiltInCommands } from './lib/command-bootstrap';
import { AnnotatedDiff } from './components/hub/AnnotatedDiff';
import { TaskDiffOverlay } from './components/hub/TaskDiffOverlay';
import { AttemptsOverlay } from './components/hub/AttemptsOverlay';
import { AttentionSection } from './components/hub/AttentionSection';
import { ModelReportPanel } from './components/settings/ModelReportPanel';
import { TaskPlanOverlay } from './components/hub/TaskPlanOverlay';
import { LessonsOverlay } from './components/hub/LessonsOverlay';
import { SentinelSection } from './components/hub/SentinelSection';
import { MarginaliaPanel } from './components/hub/MarginaliaPanel';
import { HubLayout } from './components/hub/HubLayout';
import { Settings, ALL_SECTION_IDS } from './components/Settings';
import { OnboardingWizard } from './components/onboarding/OnboardingWizard';
import type { SettingsTab } from './components/Settings';
import { useProjects } from './stores/projects';
import { localeReady } from './i18n';
import { useGitConnection } from './stores/git-connection';
import { useAttention } from './stores/attention';
import { useChatSessions } from './stores/chat-sessions';
import { useBackground } from './stores/background';
import { TASK_DIFF_UNCOMMITTED_MARKER } from '@shared/hunk-split';
import { useReviewNotes } from './stores/review-notes';
import { numberHunkLines } from '@shared/hunk-split';
import ReactMarkdown from 'react-markdown';
import { ANSWER_MARKDOWN, REMARK_PLUGINS } from './components/message/markdown-config';
import type { UpdateState } from '@shared/types';

/**
 * A component bench, served by the dev server at `/preview.html`.
 *
 * The app cannot be opened in a plain browser — it reads `window.api` during
 * boot and the preload bridge only exists inside Electron — so the only way to
 * look at a piece of UI used to be launching the whole desktop app and putting
 * it into the right state by hand. For a surface like the update card, which
 * appears only when a real release is pending, that is not a thing you can do
 * at all.
 *
 * So this mounts ONE component against the real stylesheet and the real store,
 * with the state chosen by the query string. What you photograph here is the
 * component that ships, not a mock of it:
 *
 *   /preview.html?c=update&s=downloaded
 *   /preview.html?c=update&s=downloading&p=46
 *
 * It is dev-only by construction: `preview.html` is not the renderer's build
 * entry (`index.html` is), so nothing here reaches a packaged app.
 */

const params = new URLSearchParams(location.search);
const component = params.get('c') ?? 'update';
const stateName = params.get('s') ?? 'downloaded';
const percent = Number(params.get('p') ?? '46');

// The notes as the v0.4.4 feed carried them (publish-release.mjs writes them).
const info = {
  version: '0.4.4',
  releaseDate: new Date().toISOString(),
  releaseNotes: [
    '335 changes, most of them in cli and hooks.',
    '',
    '### Everything in this release',
    '',
    '- **fleet**: done-when commands, run by the harness when a task finishes',
    '- **hub**: "Needs you" lists what waits on the user across chats and tasks',
    "- **fleet**: fix a pull request's red CI from its failing job logs",
    '- **fleet**: /attempts runs one brief in parallel worktrees and keeps one',
    "- **changes**: the noted hunk's focus ring still carried the global halo",
  ].join('\n'),
} as never;

const UPDATE_STATES: Record<string, UpdateState> = {
  available: { status: 'available', info },
  downloading: {
    status: 'downloading',
    progress: { percent, transferred: 0, total: 44_900_000, bytesPerSecond: 0 },
  },
  downloaded: { status: 'downloaded', info },
};

/** A catalogue the size of the one that actually hurts: OpenRouter's. */
function fakeCatalogue(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `vendor-${i % 40}/model-${i}`,
    displayName: `Vendor ${i % 40} Model ${i}`,
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
  })) as never;
}

function Bench() {
  if (component === 'transcript') {
    // The real transcript components, with demo contents. Nothing here comes
    // from a conversation on this machine — those are the user's own client
    // projects, and a launch video is not the place for somebody's private
    // work. What is real is the rendering: these are the components that ship.
    useChat.setState({
      turns: [
        { kind: 'user', turn: demoUserTurn },
        { kind: 'assistant', turn: demoAssistantTurn },
      ],
      toolCalls: demoToolCalls,
      busy: false,
    } as never);
    return (
      /* The app's own reading measure: 720px is ~75 characters at the body
         size, and the transcript is built around it. */
      <div className="vlm-preview-transcript" style={{ width: 720, margin: '0 auto', padding: '28px 0' }}>
        <UserMessage turn={demoUserTurn} turnIndex={0} />
        <AssistantMessage turn={demoAssistantTurn} turnIndex={1} lastUserText={demoUserTurn.text} />
      </div>
    );
  }

  if (component === 'timeline') {
    // The real virtualised timeline over a long settled conversation — the
    // surface whose folds move every turn below them.
    const { turns, toolCalls } = demoConversation(Number(params.get('n') ?? '30'), Number(params.get('k') ?? '9'));
    useChat.setState({ turns, toolCalls, busy: false } as never);
    return (
      // The app's own nesting (HubCenter): without the stack's min-height the
      // timeline's scroller never scrolls, the page does, and the virtualiser
      // renders every turn — a bench measuring the wrong list.
      <main className="vlm-hub-center" style={{ height: '100vh' }}>
        <div className="vlm-hub-center-stack">
          <div className="vlm-hub-timeline-wrap">
            {/* Commits and their cost, for a measuring script to read back. */}
            <Profiler id="timeline" onRender={countCommit}>
              <ChatTimeline />
            </Profiler>
          </div>
        </div>
      </main>
    );
  }

  if (component === 'mdpreview') {
    // The rail editor at a rail's width, on made-up documents: one with a
    // skill's frontmatter, one with every block a project note reaches for.
    const which = stateName === 'skill' ? 'skills/release-notes/SKILL.md' : 'docs/01-architecture.md';
    useEditorTabs.setState({
      tabs: [
        { path: 'README.md', content: DEMO_DOCS['README.md']!, dirty: false },
        { path: 'docs/01-architecture.md', content: DEMO_DOCS['docs/01-architecture.md']!, dirty: false },
        { path: 'skills/release-notes/SKILL.md', content: DEMO_DOCS['skills/release-notes/SKILL.md']!, dirty: false },
      ],
      activePath: which,
    });
    return (
      <div style={{ width: Number(params.get('w') ?? '520'), height: '100vh', borderRight: '1px solid var(--border-faint)' }}>
        <RailEditorPane />
      </div>
    );
  }

  if (component === 'notes') {
    // Review notes on a diff at the rail's default width: one saved, and the
    // hovered/active mark on another line.
    const hunk = [
      '@@ -38,7 +38,9 @@ export function loadConfig(root: string): Config {',
      '   const file = path.join(root, CONFIG_NAME);',
      '-  const raw = fs.readFileSync(file, "utf8");',
      '+  const raw = readConfigText(file);',
      '+  if (raw === null) return DEFAULT_CONFIG;',
      '   const parsed = parseConfig(raw);',
      '   validate(parsed, { strict: options.strict ?? true, allowUnknownKeys: false });',
      '+  cache.set(root, parsed);',
      '   return parsed;',
    ].join('\n');
    useReviewNotes.setState({
      notes: {
        'changes|src/config/load.ts:+40': {
          scope: 'changes', path: 'src/config/load.ts', line: 40, removed: false,
          code: '+  if (raw === null) return DEFAULT_CONFIG;',
          text: 'A missing file is fine, but an unreadable one should not silently become the defaults.',
        },
      },
    });
    return (
      <div className="vlm-rail-panel" style={{ width: Number(params.get('w') ?? '360'), padding: 12 }}>
        <AnnotatedDiff scope="changes" path="src/config/load.ts" lines={numberHunkLines(hunk)} />
      </div>
    );
  }

  if (component === 'findings') {
    // A local review's closing block, drawn as the findings card.
    const answer = [
      'Two things stop this from merging, one is a note.',
      '',
      '```findings',
      '[blocker] src/export/csv.ts:6 — a payee with a comma in it breaks the column — quote fields that contain a comma, quote or newline',
      '[major] src/export/limits.ts:2 — MAX_ROWS went from 10,000 to 1,000,000 with no streaming, so a large account is held in memory — write rows as they are read',
      '[minor] README.md:41 — the example flag is spelled --sinse — correct it to --since',
      '```',
      '',
      'Not ready to merge: the blocker corrupts exports for any payee with a comma.',
    ].join('\n');
    return (
      <div className="prose-vellum" style={{ width: Number(params.get('w') ?? '720'), margin: '0 auto', padding: '28px 16px' }}>
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
          {answer}
        </ReactMarkdown>
      </div>
    );
  }

  if (component === 'table') {
    // Tables in a chat answer, through the answer renderer, at a width the
    // query chooses: a narrow one fits, a wide one stacks.
    const answer = [
      'Two tables, one that fits and one that cannot at a narrow width:',
      '',
      '| Flag | Default | Meaning |',
      '|---|---|---|',
      '| `--since` | none | first day included |',
      '| `--format` | `csv` | `csv` or `json` |',
      '',
      '| Customer | The moment that triggers it | Willingness to pay | Note |',
      '|---|---|---|---|',
      '| Two-person workshop | Quarter close, the accountant asks for a CSV | Medium | exports once, then forgets the feature exists |',
      '| Bookkeeper with six clients | Every month end, per client | **High** — it is their billable hour | wants `export --all --since=2026-07-01` from a script |',
    ].join('\n');
    return (
      <div className="prose-vellum" style={{ width: Number(params.get('w') ?? '720'), margin: '0 auto', padding: '28px 16px' }}>
        <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={ANSWER_MARKDOWN}>
          {answer}
        </ReactMarkdown>
      </div>
    );
  }

  if (component === 'taskdiff') {
    // A finished fleet task's diff, with one note already on it.
    const diff = [
      'diff --git a/src/export/csv.ts b/src/export/csv.ts',
      'index 1111111..2222222 100644',
      '--- a/src/export/csv.ts',
      '+++ b/src/export/csv.ts',
      '@@ -1,6 +1,9 @@',
      " import { rowsFor } from '../store';",
      ' ',
      ' export function toCsv(accountId: string): string {',
      '-  return rowsFor(accountId).map((r) => r.join(",")).join("\\n");',
      '+  const rows = rowsFor(accountId);',
      '+  const header = ["date", "payee", "amount_minor"];',
      '+  return [header, ...rows].map((r) => r.join(",")).join("\\n");',
      ' }',
    ].join('\n') + TASK_DIFF_UNCOMMITTED_MARKER + [
      'diff --git a/src/export/limits.ts b/src/export/limits.ts',
      '--- a/src/export/limits.ts',
      '+++ b/src/export/limits.ts',
      '@@ -2 +2 @@',
      '-export const MAX_ROWS = 10_000;',
      '+export const MAX_ROWS = 1_000_000;',
    ].join('\n');
    useReviewNotes.setState({
      notes: {
        'task:t1|src/export/csv.ts:+6': {
          scope: 'task:t1', path: 'src/export/csv.ts', line: 6, removed: false,
          code: '+  return [header, ...rows].map((r) => r.join(",")).join("\\n");',
          text: 'A payee with a comma in it breaks the column. Quote fields that need it.',
        },
      },
    });
    return (
      <TaskDiffOverlay
        data={{
          taskId: 't1', prompt: 'Add a CSV export for the accountant', branch: 'vellum/csv-export', shortstat: '2 files changed, 4 insertions(+), 2 deletions(-)', diff, mergeable: true,
          acceptance: [
            { command: 'npx vitest run src/export', status: 'fail', exitCode: 1, tail: ' FAIL  src/export/csv.test.ts > quotes a payee with a comma\nAssertionError: expected \'Smith, J\' to be \'"Smith, J"\'\n Test Files  1 failed (1)' },
            { command: 'grep -q amount_minor src/export/csv.ts', status: 'pass', exitCode: 0 },
            { command: 'npx tsc --noEmit', status: 'not-run', reason: 'the task was stopped', code: 'stopped' },
          ],
        }}
        onClose={() => {}}
        onMerged={() => {}}
      />
    );
  }

  if (component === 'code') {
    // Fenced blocks in the answer column, one of each shape the chrome has
    // to hold: a README's commands, a titled file, a Windows shell, a script,
    // prose in a fence, and a block long enough to fold.
    return (
      <div className="prose-vellum" style={{ width: 720, margin: '0 auto', padding: '28px 0' }}>
        {DEMO_BLOCKS.map((b, i) => (
          <MarkdownCodeBlock key={i} code={b.code} lang={b.lang} filePath={b.filePath} />
        ))}
      </div>
    );
  }

  if (component === 'btw') {
    // The side answer on the composer's lid, in each state it can be in.
    const q = 'Which file decides the read window, and is it per model?';
    useSideQuestion.setState({
      current:
        stateName === 'asking'
          ? { id: 1, chatId: null, question: q, status: 'asking' }
          : stateName === 'failed'
            ? { id: 1, chatId: null, question: q, status: 'failed', reason: 'Ollama Cloud rejected the API key (HTTP 401). Open Settings and re-enter the key for Ollama Cloud.' }
            : {
                id: 1,
                chatId: null,
                question: q,
                status: 'answered',
                provider: 'Ollama Cloud',
                model: 'gpt-oss:20b',
                answer:
                  '`tools/file-ops.ts` — `DEFAULT_WINDOW_LINES` is 500 for every model.\n\nAn explicit range lifts it to `MAX_WINDOW_LINES` (2,000); nothing in the session changes it per model.',
              },
    });
    return (
      <div style={{ width: 720, margin: '0 auto', paddingTop: 200 }}>
        <div className="vlm-hub-input-wrap">
          <SideAnswerDock />
          <div className="vlm-composer-outer">
            <div className="vlm-soft-card-lg" style={{ height: 96, padding: '14px 16px', color: 'var(--text-muted)', fontSize: 14 }}>
              Ask, plan, build…
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (component === 'model') {
    // The picker's own cost, with no IPC and no network in the way: if the
    // stutter is in rendering, it is visible here; if it is not, it is in the
    // round trip and the fix belongs elsewhere.
    const count = Number(params.get('n') ?? '320');
    useChat.setState({
      provider: 'openrouter' as never,
      model: 'vendor-1/model-1',
      configuredProviders: ['openrouter', 'anthropic', 'openai'] as never,
      modelsByProvider: { openrouter: fakeCatalogue(count) } as never,
      workspaceRoot: null,
    });
    return (
      <div style={{ padding: 40, display: 'flex', alignItems: 'flex-end', minHeight: '70vh' }}>
        <ModelPicker />
      </div>
    );
  }

  if (component === 'github') {
    return <GitHubBench />;
  }

  if (component === 'automations') {
    return <AutomationsBench />;
  }
  if (component === 'attempts') {
    return <AttemptsBench />;
  }
  if (component === 'sentinel') {
    return <SentinelBench />;
  }
  if (component === 'app') {
    return <AppBench />;
  }
  if (component === 'settings') {
    // Every tab against the proxy bridge: ?c=settings&s=<tab id>. The answers
    // are the shapes the tabs read as objects; everything else is an empty list.
    useChat.setState({ workspaceRoot: 'C:/work/ledger' } as never);
    useGitConnection.setState({ connection: SETTINGS_CONNECTION as never, loaded: true });
    (window as unknown as { api: unknown }).api = proxyApi(SETTINGS_ANSWERS);
    const tab = (params.get('s') ?? 'general') as SettingsTab;
    return <Settings initialTab={ALL_SECTION_IDS.includes(tab) ? tab : 'general'} onClose={() => undefined} />;
  }
  if (component === 'onboarding') {
    (window as unknown as { api: unknown }).api = proxyApi(SETTINGS_ANSWERS);
    return <OnboardingWizard onComplete={() => undefined} />;
  }
  if (component === 'marginalia') {
    return <MarginaliaBench />;
  }
  if (component === 'compacted') {
    // A turn in which the context was made smaller, both ways it can say so.
    const kind = params.get('s') === 'summarised' ? 'summarised' : 'pruned';
    const turn = { ...demoAssistantTurn, compacted: kind === 'pruned'
      ? { kind, beforeTokens: 118_400, afterTokens: 61_200, keptTurns: 8, forgottenFiles: 3 }
      : { kind, beforeTokens: 142_000, afterTokens: 38_000, keptTurns: 8 } };
    useChat.setState({ turns: [{ kind: 'user', turn: demoUserTurn }, { kind: 'assistant', turn }], toolCalls: demoToolCalls, busy: false } as never);
    return (
      <div className="vlm-preview-transcript" style={{ width: 720, margin: '0 auto', padding: '28px 0' }}>
        <UserMessage turn={demoUserTurn} turnIndex={0} />
        <AssistantMessage turn={turn as never} turnIndex={1} lastUserText={demoUserTurn.text} />
      </div>
    );
  }
  if (component === 'attention') {
    return <AttentionBench />;
  }
  if (component === 'modelreport') {
    return <ModelReportBench />;
  }
  if (component === 'taskplan') {
    return <TaskPlanBench />;
  }
  if (component === 'quickfile') {
    return <QuickFileBench />;
  }

  if (component === 'palette') {
    // Registered once: the query string never changes, so neither does this.
    if (!commandsRegistered) {
      registerBuiltInCommands({ openSettings: () => undefined });
      commandsRegistered = true;
    }
    return <CommandPaletteOverlay open onClose={() => undefined} />;
  }

  if (component !== 'update') {
    return <p style={{ color: '#ABABA8', padding: 24 }}>Unknown component: {component}</p>;
  }

  return <UpdateBench />;
}

/**
 * Its own component, because it is the one bench with a hook.
 *
 * `Bench` returns early for every other component, so an effect written after
 * those returns is a conditional hook — harmless here only because `component`
 * is read once from the query string and never changes, which is an argument
 * about this file rather than about the rule. A bench per component costs
 * nothing and states the intent.
 *
 * Seed with `available` and then step to the asked-for state, because that is
 * the order the real updater produces. It matters: `downloading` carries no
 * version, so a component that only ever SAW `downloading` cannot show one —
 * and dropping the bench straight into that state would have hidden the very
 * bug this bench was built to catch.
 */
function UpdateBench() {
  useUpdater.setState({ state: UPDATE_STATES['available']!, subscribe: () => () => {} });
  useEffect(() => {
    if (stateName === 'available') return;
    useUpdater.setState({ state: UPDATE_STATES[stateName] ?? UPDATE_STATES['downloaded']! });
  }, []);

  return <UpdateCard />;
}

/**
 * The clone picker (`?c=github`) and the publish form (`?c=github&s=publish`).
 *
 * The repositories are made up — a real account's list is somebody's private
 * work. What is real is the shape the list has to survive: long descriptions,
 * private and public mixed, owners of different lengths, one with no
 * description at all. A description long enough to push the name out of its
 * row is the case this bench was written for.
 */
const DEMO_REPOS = [
  { nameWithOwner: 'kenar-studio/bindery', isPrivate: true, description: 'The bindery site — a single index.html, inline CSS, no build step, deployed by hand every Friday.' },
  { nameWithOwner: 'kenar-studio/ledger', isPrivate: false, description: 'A local-first ledger for a two-person workshop: SQLite, one window, no account.' },
  { nameWithOwner: 'harbor-labs/harbor-api', isPrivate: true, description: 'HTTP API for harbour berth bookings. Fastify, Postgres, cursor pagination on every list, idempotency keys on every write.' },
  { nameWithOwner: 'harbor-labs/tide-tables', isPrivate: false, description: null },
  { nameWithOwner: 'mira/dotfiles', isPrivate: false, description: 'Shell, editor and terminal settings.' },
  { nameWithOwner: 'mira/field-notes', isPrivate: true, description: 'Notes from site visits, one Markdown file per day, rendered to a static site on push.' },
  { nameWithOwner: 'northwind-cooperative/member-portal', isPrivate: true, description: 'Where members see their shares, their votes and the minutes of every meeting since 2019.' },
  { nameWithOwner: 'mira/sketches', isPrivate: false, description: 'Canvas experiments.' },
];

function GitHubBench() {
  // Installed while rendering, not in an effect: the overlay asks for the
  // clone folder in its own mount effect, and a child's effects run first.
  (window as unknown as { api: unknown }).api = {
    github: {
      listRepos: async () => DEMO_REPOS,
      defaultCloneDir: async () => 'C:\\Users\\mira\\VellumCode\\repos',
      clone: async () => new Promise(() => {}),
      publish: async () => new Promise(() => {}),
    },
  };
  useEffect(() => {
    useChat.setState({ workspaceRoot: 'C:/Users/mira/code/field-notes' } as never);
    window.dispatchEvent(new CustomEvent(stateName === 'publish' ? 'vlm:publish-repo' : 'vlm:clone-repo'));
  }, []);
  return <GitHubRepoOverlay />;
}

/** The Ctrl+P picker (`?c=quickfile`) over a made-up project: deep paths and
 *  short ones, so the name/folder split has something to do. */
const DEMO_FILES = [
  'src/app/page.tsx',
  'src/app/layout.tsx',
  'src/components/ledger/EntryRow.tsx',
  'src/components/ledger/EntryForm.tsx',
  'src/lib/money.ts',
  'src/lib/money.test.ts',
  'src/server/routes/entries.ts',
  'docs/decisions/0004-store-money-as-minor-units.md',
  'package.json',
  'README.md',
];

let commandsRegistered = false;

/** `?c=code` — made-up blocks, one per shape the block's chrome must hold. */
const DEMO_BLOCKS: Array<{ code: string; lang?: string; filePath?: string }> = [
  { lang: 'bash', code: 'npm run dev\n# or\nyarn dev\n# or\npnpm dev\n# or\nbun dev' },
  {
    lang: 'ts',
    filePath: 'src/lib/money.ts',
    code: [
      '/** Minor units: an amount is never a float. */',
      'export function toMinorUnits(amount: string, exponent = 2): bigint {',
      "  const [whole, fraction = ''] = amount.split('.');",
      "  return BigInt(whole + fraction.padEnd(exponent, '0').slice(0, exponent));",
      '}',
    ].join('\n'),
  },
  { lang: 'powershell', code: 'Get-ChildItem -Recurse `\n  -Filter *.log |\n  Remove-Item\n# then\nnpm test' },
  { lang: 'bash', code: '#!/usr/bin/env bash\nset -euo pipefail\nnpm ci\nnpm run build' },
  { lang: 'text', code: 'Ship the ledger export first. The backup job can wait a week; nobody has lost data yet, and the export is what the accountant is asking for.' },
  {
    lang: 'json',
    code: JSON.stringify(
      Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`entry${i + 1}`, { cents: (i + 1) * 1250, category: i % 2 ? 'materials' : 'rent' }])),
      null,
      2
    ),
  },
];

/** Made-up documents for `?c=mdpreview` — a ledger app's notes, not anybody's
 *  real project. */
const DEMO_DOCS: Record<string, string> = {
  'README.md': '# Ledger\n\nA local-first ledger for a two-person workshop.\n',
  'docs/01-architecture.md': [
    '# 01 — Architecture',
    '',
    'The ledger is one window over one SQLite file. Nothing leaves the machine unless an export is asked for; see [the product note](00-product.md) for why.',
    '',
    '## Versions (checked 2026-09-19)',
    '',
    '| Package | Version | Note |',
    '|---|---|---|',
    '| Electron | **38.1** | the last line with the old sandbox flag |',
    '| better-sqlite3 | 12.2 | rebuilt for Electron by `postinstall` |',
    '| Zod | 4.x | every IPC payload is parsed, not cast |',
    '',
    '## Who pays for an export',
    '',
    '| Customer | The moment that triggers it | Willingness to pay | Note |',
    '|---|---|---|---|',
    '| Two-person workshop | Quarter close, the accountant asks for a CSV | Medium | exports once, then forgets the feature exists |',
    '| Bookkeeper with six clients | Every month end, per client | **High** — it is their billable hour | wants `export --all --since=2026-07-01` from a script |',
    '| Solo maker | Tax week | Low | the free tier covers them |',
    '',
    '```sh',
    'ledger export --format csv --since 2026-07-01 --until 2026-09-30 --out ~/Documents/ledger/q3-2026-export-for-the-accountant.csv',
    '```',
    '',
    '### What changed in 12.x',
    '',
    '- `Database#pragma` returns rows, not a scalar — `simple: true` restores the old shape',
    '- WAL is the default; the backup job copies `ledger.db-wal` too',
    '- [ ] migrate the three call sites in `src/main/store.ts`',
    '- [x] pin the version in `package.json`',
    '',
    '> [!NOTE]',
    '> Money is stored in minor units. A float never touches an amount — see [store money as minor units](decisions/0004-store-money-as-minor-units.md#consequences).',
    '',
    '## Folder layout',
    '',
    '```text',
    'src/',
    '  main/        store, backup, IPC handlers',
    '  renderer/    one React tree, no router',
    '  shared/      the Zod schemas both sides import',
    '```',
    '',
    '#### Reading order',
    '',
    '1. `src/shared/schema.ts` — every shape starts here',
    '2. `src/main/store.ts` — the only module that opens the file',
    '3. [Jump to the versions table](#versions-checked-2026-09-19)',
    '',
    '![Entry form, empty state](./img/entry-form.png)',
    '',
    '---',
    '',
    'Questions go to the shared inbox: [ops@ledger.example](mailto:ops@ledger.example). Upstream docs: [better-sqlite3](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md).',
  ].join('\n'),
  'skills/release-notes/SKILL.md': [
    '---',
    'name: release-notes',
    'description: Write the notes for a release from the commits since the last tag. Use when a version is being cut, never for a single change.',
    'allowed-tools:',
    '  - execute_command',
    '  - read_file',
    'disable-model-invocation: false',
    '---',
    '',
    '# Release notes',
    '',
    'Read `git log <last-tag>..HEAD --no-merges`, group the commits by what a user notices, and write one line per change in the voice of the product.',
    '',
    '## Rules',
    '',
    '- A fix is named by what stopped going wrong, not by the file it touched.',
    '- Nothing internal: a refactor with no visible effect is not a note.',
  ].join('\n'),
};

/** Read by the fold measurement: how many times the timeline committed, and
 *  what those commits cost. */
const commits = { count: 0, ms: 0 };
(window as unknown as { __commits: typeof commits }).__commits = commits;
const countCommit: ProfilerOnRenderCallback = (_id, _phase, actualDuration) => {
  commits.count += 1;
  commits.ms += actualDuration;
};

function QuickFileBench() {
  (window as unknown as { api: unknown }).api = {
    workspace: { getAllFiles: async () => DEMO_FILES.map((path) => ({ path })) },
  };
  useEffect(() => {
    useChat.setState({ workspaceRoot: 'C:/Users/mira/code/ledger' } as never);
    window.dispatchEvent(new CustomEvent('vellum:open-file-picker'));
  }, []);
  return <QuickFileOverlay />;
}

/** Three attempts at one brief. `s=live` (one still running), `s=settled`
 *  (default: ready to choose), `s=kept` (the first kept, the others set aside). */
function AttemptsBench() {
  const now = Date.now();
  const MIN = 60_000;
  const prompt = 'Add a CSV export for the accountant: one row per transaction, amounts in minor units, a header row.';
  const lane = (id: string, over: object) => ({ id, prompt, mode: 'agent', attemptGroup: 'g1', createdAt: now - 9 * MIN, startedAt: now - 9 * MIN, branch: `vellum/csv-export-${id}`, ...over });
  const kept = stateName === 'kept';
  const tasks = [
    lane('a1', { status: 'completed', ...(kept ? { landed: 'merged' } : {}), acceptance: [{ command: 'npx vitest run src/export', status: 'pass', exitCode: 0 }, { command: 'grep -q amount_minor src/export/csv.ts', status: 'pass', exitCode: 0 }], endedAt: now - 4 * MIN, check: { status: 'pass', stages: ['typecheck', 'tests'] }, recentOutput: ['Added src/export/csv.ts with a quoted-field writer and a test for payees with commas in them.'] }),
    lane('a2', { model: 'qwen3-coder', status: stateName === 'live' ? 'running' : 'completed', acceptance: stateName === 'live' ? [{ command: 'npx vitest run src/export', status: 'pending' }, { command: 'grep -q amount_minor src/export/csv.ts', status: 'pending' }] : [{ command: 'npx vitest run src/export', status: 'fail', exitCode: 1, tail: 'FAIL header row' }, { command: 'grep -q amount_minor src/export/csv.ts', status: 'pass', exitCode: 0 }], ...(stateName === 'live' ? {} : { endedAt: now - 2 * MIN, check: { status: 'fail', stage: 'tests', errorCount: 2 } }), recentOutput: ['Wrote the exporter; two tests fail on the header row order.'], discarded: kept }),
    lane('a3', { model: 'kimi-k2', status: 'failed', endedAt: now - 6 * MIN, error: 'The provider refused the request: rate limited for 60 s.', discarded: kept }),
  ];
  useBackground.setState({ tasks } as never);
  (window as unknown as { api: unknown }).api = {
    background: {
      onUpdate: () => () => {},
      diff: async (id: string) => ({ branch: `vellum/csv-export-${id}`, diff: '', shortstat: id === 'a1' ? ' 3 files changed, 64 insertions(+), 2 deletions(-)' : ' 2 files changed, 41 insertions(+)' }),
    },
  };
  return <AttemptsOverlay group="g1" onClose={() => {}} onViewDiff={() => {}} />;
}

/** A task plan: `s=draft` (the review card, default) or `s=progress`. */
const DEMO_TASK_PLAN = {
  id: 'p1',
  request: 'CSV export for the accountant: one row per transaction, amounts in minor units, and a button on the ledger page.',
  createdAt: Date.now(),
  draftedBy: 'deepseek-flash',
  nodes: [
    { id: 'writer', title: 'CSV writer', brief: 'Add src/export/csv.ts: toCsv(accountId) returns one row per transaction with a header row; quote fields that contain commas; amounts stay in minor units.', parent: null, done: ['npx vitest run src/export'] },
    { id: 'route', title: 'Download route', brief: 'Add GET /api/accounts/:id/export.csv that streams toCsv with a Content-Disposition filename.', parent: 'writer', done: ['npx vitest run src/api/export'] },
    { id: 'button', title: 'Export button', brief: 'Add an Export CSV button to the ledger page that calls the route.', parent: 'route', done: [] },
    { id: 'docs', title: 'Accountant guide', brief: 'Document the export in docs/accountant.md.', parent: null, done: ['grep -q "Export CSV" docs/accountant.md'] },
  ],
};

function TaskPlanBench() {
  const plan = DEMO_TASK_PLAN;
  const now = Date.now();
  const step = (node: string, over: object) => ({ id: `t-${node}`, prompt: node, mode: 'agent', status: 'completed', createdAt: now, branch: `vellum/${node}`, planId: 'p1', planNode: node, ...over });
  if (stateName === 'progress') {
    useBackground.setState({
      tasks: [
        step('writer', { acceptance: [{ command: 'npx vitest run src/export', status: 'pass', exitCode: 0 }] }),
        step('docs', { acceptance: [{ command: 'grep -q "Export CSV" docs/accountant.md', status: 'fail', exitCode: 1, tail: '' }] }),
        step('route', { status: 'running', acceptance: [{ command: 'npx vitest run src/api/export', status: 'pending' }] }),
      ],
    } as never);
  }
  (window as unknown as { api: unknown }).api = { taskPlans: { list: async () => [plan], start: async () => plan, mergeAll: async () => ({ merged: 0 }) } };
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('vlm:open-task-plan', { detail: stateName === 'progress' ? { planId: 'p1' } : { draft: DEMO_TASK_PLAN } }));
  }, []);
  return <TaskPlanOverlay />;
}

/** Settings → Providers' model report, over this machine's real mix of models. */
function ModelReportBench() {
  const req = (model: string, provider: string, n: number, failed: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `${model}-${i}`, ts: Date.now() - i * 60_000, provider, model, status: i < failed ? 'error' : 'ok', inputTokens: 1, outputTokens: 1 }));
  (window as unknown as { api: unknown }).api = {
    modelReport: {
      habits: async () => [
        { model: 'deepseek-flash', turns: 64, repairs: [
          { kind: 'said-twice', count: 14, rate: 14 / 64, inPrompt: true },
          { kind: 'tag-wrapped-args', count: 9, rate: 9 / 64, inPrompt: true },
          { kind: 'cut-off', count: 2, rate: 2 / 64, inPrompt: false },
        ] },
        { model: 'gpt-oss:120b', turns: 212, repairs: [
          { kind: 'completion-leak', count: 11, rate: 11 / 212, inPrompt: false },
          { kind: 'arg-leak', count: 3, rate: 3 / 212, inPrompt: false },
        ] },
        { model: 'qwen3-coder', turns: 30, repairs: [] },
      ],
    },
    llmAudit: { list: async () => [...req('gpt-oss:120b', 'ollama', 240, 9), ...req('deepseek-flash', 'deepseek', 70, 6), ...req('qwen3-coder', 'ollama', 31, 0), ...req('kimi-k2', 'openrouter', 3, 1)] },
  };
  return (
    <div style={{ width: 640, margin: '24px auto' }}>
      <ModelReportPanel />
    </div>
  );
}

/** A ledger project on a machine with one provider key and a GitHub login. */
const SETTINGS_CONNECTION = {
  gitAvailable: true,
  gitVersion: '2.47.1',
  identity: { name: 'Mira Kaya', email: 'mira@kenar.studio' },
  isRepo: true,
  branch: 'main',
  upstream: 'origin/main',
  ahead: 2,
  behind: 0,
  remotes: [{ name: 'origin', url: 'https://github.com/kenar-studio/ledger.git' }],
  github: { cliInstalled: true, login: 'mira', tokenSource: 'gh', scopes: ['repo', 'read:org'] },
};
const SETTINGS_ANSWERS: Record<string, unknown> = {
  'account.getState': { phase: { phase: 'idle' }, profile: null },
  'license.getStatus': { tier: 'free', payload: null, gracePeriod: false },
  'index.getStatus': { count: 1240, progress: { state: 'idle', current: 0, total: 0 }, lastError: null, accountRefused: false, embedder: { name: 'OpenRouter', model: 'openai/text-embedding-3-small' } },
  'index.getSettings': null,
  'permissionRules.getAll': {
    global: [{ pattern: 'execute_command(rm -rf *)', effect: 'deny', source: 'global' }],
    workspace: [{ pattern: 'execute_command(npm test*)', effect: 'allow', source: 'workspace' }],
    health: { global: { failure: null, skipped: 0 }, workspace: { failure: null, skipped: 0 } },
  },
  'spend.getStatus': {
    limits: { dailyTokens: 2_000_000, monthlyTokens: 40_000_000, warnThreshold: 0.8 },
    usage: { today: { input: 412_000, output: 38_000, total: 450_000 }, month: { input: 9_100_000, output: 820_000, total: 9_920_000 } },
    blocked: false,
    warnings: [],
  },
  'spend.breakdown': { window: 'today', byModel: [{ model: 'deepseek-flash', provider: 'deepseek', input: 412_000, output: 38_000, total: 450_000 }], byChat: [], byTool: [] },
  'memory.list': {
    workspaceRoot: 'C:/work/ledger',
    entries: [
      { id: 'm1', name: 'Amounts are minor units', description: 'Every amount is an integer number of cents; never format as a float.', type: 'project', pinned: true, updatedAt: Date.now() - 86_400_000 },
      { id: 'm2', name: 'Prefers small commits', description: 'One logical change per commit, message says why.', type: 'feedback', pinned: false, updatedAt: Date.now() - 3 * 86_400_000 },
    ],
  },
  'marketplace.fetch': { schemaVersion: '1', listings: [] },
  'marketplace.refresh': { schemaVersion: '1', listings: [] },
  'gitConnection.status': SETTINGS_CONNECTION,
  'github.hasToken': false,
  'appSettings.get': {},
  'workspace.getCurrent': 'C:/work/ledger',
};

/**
 * A `window.api` for surfaces that call many namespaces: `on*` hands back an
 * unsubscribe, everything else resolves to what `answers` names for
 * `namespace.method`, or to an empty list — the shape most readers iterate.
 */
function proxyApi(answers: Record<string, unknown>): unknown {
  return new Proxy({}, {
    get: (_t, ns: string) => new Proxy({}, {
      get: (_u, method: string) => (..._args: unknown[]) =>
        method.startsWith('on') ? () => undefined : Promise.resolve(`${ns}.${method}` in answers ? answers[`${ns}.${method}`] : []),
    }),
  });
}

/**
 * The whole window: top bar, sidebar, centre and rail, as a person opens it.
 *
 * Every `window.api` call answers from a proxy — `on*` subscriptions hand
 * back an unsubscribe, everything else resolves to what `API_ANSWERS` names or
 * to nothing — so the shell mounts without the preload bridge. `s=chat` puts
 * a conversation in the centre; the default is the welcome screen.
 */
function AppBench() {
  const now = Date.now();
  const MIN = 60_000;
  const project = { id: 'p1', name: 'ledger', workspaceId: 'w1', workspaceRoot: 'C:/work/ledger', createdAt: now - 90 * 24 * 60 * MIN, lastOpenedAt: now };
  const chat = (id: string, title: string, minsAgo: number) => ({ id, title, workspaceId: 'w1', created: now - minsAgo * MIN, updated: now - minsAgo * MIN, messageCount: 6, archived: false });
  const sessions = [
    chat('c1', 'Move the ledger to cursor pagination', 4),
    chat('c2', 'Why is the nightly import slow?', 42),
    chat('c3', 'Quote payee names that contain a comma', 180),
    chat('c4', 'Draft the release notes for 2.3', 60 * 26),
  ];
  const API_ANSWERS: Record<string, unknown> = {
    'projects.list': [project],
    'chatSessions.list': sessions,
    'chatSessions.listAll': sessions,
    'workspace.getCurrent': project.workspaceRoot,
    'sentinel.get': null,
    'brain.pendingLessons': [],
    'background.list': [],
    'remote.list': [],
  };
  (window as unknown as { api: unknown }).api = proxyApi(API_ANSWERS);
  useProjects.setState({ projects: [project], bootstrap: () => () => undefined } as never);
  useChatSessions.setState({ sessions, activeChatId: params.get('s') === 'chat' ? 'c1' : null } as never);
  useChat.setState({ workspaceRoot: project.workspaceRoot, busy: false } as never);
  useGitConnection.setState({ connection: { isRepo: true, branch: 'main', remotes: [], github: { login: 'mira' } } as never, loaded: true });
  if (params.get('s') === 'chat') {
    useChat.setState({ turns: [{ kind: 'user', turn: demoUserTurn }, { kind: 'assistant', turn: demoAssistantTurn }], toolCalls: demoToolCalls } as never);
  }
  return (
    <div style={{ height: '100vh' }}>
      <HubLayout overlays={null} />
    </div>
  );
}

/** A repository's sentinel in the sidebar: a goal, an open proposal, one held, and its week. */
function SentinelBench() {
  const now = Date.now();
  const MIN = 60_000;
  useChat.setState({ workspaceRoot: 'C:/work/ledger' } as never);
  useGitConnection.setState({ connection: { isRepo: true } as never, loaded: true });
  useBackground.setState({ tasks: [] } as never);
  const p = (over: object) => ({ id: 'p', title: '', brief: '', reason: '', source: 'goal', ref: null, done: [], createdAt: now - 30 * MIN, state: 'open', ...over });
  const view = {
    root: 'C:/work/ledger',
    config: { goal: 'Make the CSV export something an accountant can open in Excel without fixing it first', enabled: true, everyMinutes: 180, start: 'ask', finish: 'ask', neverTouch: ['migrations/**'], looksAt: ['issues', 'checks', 'markers'] },
    proposals: [
      p({ id: 'p1', title: 'Quote payee names that contain a comma or a double quote', brief: 'Wrap such fields in double quotes and double any quote inside.', reason: 'Issue #41: "Smith, J" splits into two columns.', source: 'issue', ref: 'issue#41', done: ['npx vitest run src/export'] }),
      p({ id: 'p2', title: 'Write amounts in minor units with a header row', reason: 'The goal names Excel; a header row is what it expects.', state: 'started', taskId: 't9', startedBy: 'sentinel', heldCode: 'dirty-tree' }),
    ],
    lastPatrol: { at: now - 12 * MIN, result: 'proposed', detail: '2 new', unavailable: ['checks'] },
    patrolling: false,
    nextPatrolAt: now + 150 * MIN,
    muted: ['marker'],
    week: { proposed: 7, started: 4, landed: 2, skipped: 2, asked: 5 },
    progress: { text: 'Quoting is the last thing between the export and a clean open in Excel; the header row is in review.', at: now - 12 * MIN },
    waitingOn: null,
    restingUntil: null,
  };
  (window as unknown as { api: unknown }).api = {
    sentinel: { get: async () => view, onChanged: () => () => {} },
    remote: { list: async () => [] },
  };
  return (
    <div style={{ width: 272, margin: '24px', background: 'var(--bg-sidebar)', padding: '8px 0' }}>
      <SentinelSection />
    </div>
  );
}

/** The rail's Marginalia tab over a small ledger app. */
function MarginaliaBench() {
  useChat.setState({ workspaceRoot: 'C:/work/ledger' } as never);
  useGitConnection.setState({ connection: { isRepo: true } as never, loaded: true });
  const claim = (text: string, path: string | null, line: number | null, stale = false) => ({ text, path, line, stale });
  const sections = [
    { section: 'map', generatedAt: 0, model: null, note: null, claims: [
      claim('src/export holds every file format the ledger writes; csv.ts is the only one users open.', 'src/export/csv.ts', 1),
      claim('src/store is the single place rows are read from the database.', 'src/store/index.ts', 1),
    ] },
    { section: 'pitfalls', generatedAt: 0, model: 'deepseek-flash', note: null, claims: [
      claim('Amounts are integers in minor units; formatting them as floats lost a cent on 0.29.', 'src/export/csv.ts', 14),
      claim('Retries were counted twice when the import restarted mid-batch.', 'src/import/batch-runner-with-a-rather-long-name.ts', 207, true),
    ] },
    { section: 'decisions', generatedAt: 0, model: 'deepseek-flash', note: null, claims: [
      claim('Exports stream row by row so a year of transactions never sits in memory.', 'src/export/stream.ts', 3),
    ] },
  ];
  (window as unknown as { api: unknown }).api = {
    brain: {
      status: async () => ({ exists: true, sections: sections.map((x) => ({ section: x.section, claims: x.claims.length, stale: x.claims.filter((c) => c.stale).length, generatedAt: 0, model: null, note: null })), staleTotal: 1 }),
      read: async () => sections,
      pendingLessons: async () => [{ taskId: 't1', title: 'Add a CSV export for the accountant', lessons: [{}, {}] }],
      onChanged: () => () => {},
      onLessonsChanged: () => () => {},
    },
  };
  return (
    <div style={{ width: 360, height: 820, margin: '24px', background: 'var(--bg-surface)', border: '1px solid var(--border-faint)' }}>
      <MarginaliaPanel />
    </div>
  );
}

/** The sidebar's "Needs you" with one item of every kind. */
function AttentionBench() {
  const now = Date.now();
  const MIN = 60_000;
  const chat = (id: string, title: string) => ({ id, title, workspaceId: 'w', created: now, updated: now, messageCount: 4, archived: false });
  useChatSessions.setState({
    sessions: [chat('c1', 'Move the ledger to cursor pagination'), chat('c2', 'Why is the nightly import slow?'), chat('c3', 'Draft the release notes')],
    activeChatId: null,
  } as never);
  useAttention.setState({
    outcomes: {
      c1: { kind: 'asked', at: now - 2 * MIN, question: 'Keep the offset parameter as a deprecated alias, or remove it now?' },
      c2: { kind: 'failed', at: now - 9 * MIN, message: 'The provider refused the request: rate limited for 60 s.' },
      c3: { kind: 'finished', at: now - 30 * MIN },
    },
  });
  const task = (id: string, prompt: string, over: object) => ({ id, prompt, mode: 'agent', status: 'completed', createdAt: now - 20 * MIN, endedAt: now - 5 * MIN, branch: `vellum/${id}`, ...over });
  useBackground.setState({
    tasks: [
      task('t1', 'Add a CSV export for the accountant', { check: { status: 'fail', stage: 'tests', errorCount: 2 } }),
      task('t2', 'Fix the failing CI checks on pull request #41.', { pullRequest: 41, check: { status: 'pass', stages: ['typecheck'] } }),
      task('a1', 'Rewrite the rate limiter as a token bucket', { attemptGroup: 'g' }),
      task('a2', 'Rewrite the rate limiter as a token bucket', { attemptGroup: 'g', model: 'qwen3-coder' }),
    ],
  } as never);
  (window as unknown as { api: unknown }).api = {
    brain: {
      pendingLessons: async () => [
        { taskId: 'l1', title: 'Add a CSV export for the accountant', at: now - 3 * MIN, lessons: [
          { section: 'pitfalls', claim: { text: 'Amounts are integers in minor units; never format them as decimals in exports.', anchor: { path: 'src/export/csv.ts', line: 14, hash: 'abcdef' }, stale: false } },
          { section: 'decisions', claim: { text: 'Exports stream rows; nothing buffers a whole ledger.', anchor: { path: 'src/api/export.ts', line: 9, hash: '123456' }, stale: false } },
        ] },
      ],
      onLessonsChanged: () => () => {},
    },
    // The embedding account ran out: code search matches words until it is topped up.
    index: {
      getStatus: async () => ({ count: 0, progress: { state: 'error', current: 0, total: 0 }, lastError: 'no credit', accountRefused: true, embedder: { name: 'OpenRouter', model: 'openai/text-embedding-3-small' } }),
      onError: () => () => {},
      onProgress: () => () => {},
    },
  };
  return (
    <div className="vlm-hub-sidebar" style={{ width: 280, height: '100vh' }}>
      <div className="vlm-hub-sidebar-scroll">
        <AttentionSection />
      </div>
      <LessonsOverlay />
    </div>
  );
}

/** `s=list` (default), `s=empty`, `s=form`. */
function AutomationsBench() {
  const now = Date.now();
  const HOUR = 3_600_000;
  const base = { prompt: 'Run the tests.', createdAt: now, armedAt: now, running: false };
  const items = stateName === 'empty' ? [] : [
    { ...base, id: 'a1', name: 'Nightly test triage', trigger: { kind: 'daily', at: '09:00' }, mode: 'ask', enabled: true, nextRunAt: now + 17 * HOUR, lastRunAt: now - 7 * HOUR, lastTaskId: 't1' },
    { ...base, id: 'a2', name: 'Review each commit on main', trigger: { kind: 'on-commit' }, mode: 'agent', enabled: true, nextRunAt: null, lastRunAt: now - 12 * 60_000, lastTaskId: 't2', running: true },
    { ...base, id: 'a3', name: 'Dependency audit', trigger: { kind: 'every', minutes: 360 }, mode: 'agent', enabled: true, nextRunAt: now + 2 * HOUR, lastRunAt: now - 4 * HOUR, lastError: 'Open a workspace before dispatching background tasks.' },
    { ...base, id: 'a4', name: 'Weekly changelog draft', trigger: { kind: 'daily', at: '17:30' }, mode: 'ask', enabled: false, nextRunAt: null },
  ];
  (window as unknown as { api: unknown }).api = {
    automations: {
      list: async () => items,
      save: async () => ({ ok: false, reason: 'An automation runs at most every 15 minutes.' }),
      remove: async () => true,
      setEnabled: async () => null,
      runNow: async () => null,
      onChanged: () => () => {},
    },
    background: { onUpdate: () => () => {} },
  };
  useEffect(() => {
    useChat.setState({ workspaceRoot: 'C:/Users/mira/code/ledger' } as never);
    window.dispatchEvent(new CustomEvent('vlm:open-automations'));
    if (stateName === 'form') {
      setTimeout(() => (document.querySelector('.vlm-mcp-actions button:nth-child(3)') as HTMLButtonElement | null)?.click(), 200);
    }
  }, []);
  return <AutomationsOverlay />;
}

// A backdrop so a corner-anchored component reads as being in a corner.
document.body.style.cssText =
  'margin:0;min-height:100vh;background:var(--bg-base);font-family:var(--font-sans,system-ui)';

// As the app does: paint once the reader's dictionary is in, or a component
// that reads t() without useT() would be photographed in English.
void localeReady().then(() => createRoot(document.getElementById('preview-root')!).render(<Bench />));
