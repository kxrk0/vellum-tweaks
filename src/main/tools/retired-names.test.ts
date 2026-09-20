import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * A tool must not name a tool that no longer exists.
 *
 * `web_fetch_markdown` threw `EmptyPageError` for a page with no readable text
 * — the ordinary shape of a modern single-page app — and its one recovery said
 * "Try browser_navigate to load it and browser_screenshot to read what
 * renders". Neither has existed since the browser surface became one `browser`
 * with an `action` enum. That line was the only reference to either name left
 * in `src/main` outside the comments recording their removal, so the way out
 * of a JavaScript page was two `Unknown tool` answers and a wasted turn. It
 * survived the consolidation, the guide being corrected for the same two
 * names, and every test run in between, because nothing compares prose against
 * the registry.
 *
 * The scope is `src/main/tools/**` on purpose — everything the MODEL reads,
 * descriptions and results alike. Three places outside it hold these names
 * legitimately and stay out of scope: the CLI's `NON_CLI_TOOL_NAMES`, which
 * keeps an archived transcript filtering the way it did when it was written;
 * the renderer's replay sets, which render chats from before the removal; and
 * `agent/prompts/base.ts`, whose line names them to say they do NOT exist ("There is
 * no `git_diff`, `npm_install`, `run_tsc` or `gh_pr_list` tool").
 *
 * Comments are stripped first, for the reason the other source gates do it:
 * the paragraph explaining a removal names the thing removed.
 */

/** Tool objects that were deleted, by the name the model used to call them. */
const RETIRED_TOOL_NAMES = [
  'browser_navigate',
  'browser_screenshot',
  'browser_click',
  'browser_type',
  'browser_get_html',
  'browser_close',
  'open_in_browser',
  'show_file_to_user',
  'fetch_url',
  'post_url',
  'check_url_status',
  'dispatch_background_task',
  'request_tool',
] as const;

const TOOLS_DIR = path.join(__dirname);

function toolSources(): Array<{ file: string; code: string }> {
  return fs
    .readdirSync(TOOLS_DIR)
    .filter((f) => f.endsWith('.ts') && !f.includes('.test.'))
    .map((f) => ({
      file: f,
      code: stripComments(fs.readFileSync(path.join(TOOLS_DIR, f), 'utf-8')),
    }));
}

describe('what a tool tells the model', () => {
  it('never names a tool that was removed', () => {
    const found: string[] = [];
    for (const { file, code } of toolSources()) {
      code.split(/\r?\n/).forEach((line, i) => {
        for (const name of RETIRED_TOOL_NAMES) {
          if (line.includes(name)) {
            found.push(`${file}:${i + 1} names "${name}" — ${line.trim().slice(0, 90)}`);
          }
        }
      });
    }
    expect(found, found.join('\n')).toEqual([]);
  });

  it('reads the files it claims to', () => {
    // A gate over an empty list passes for the wrong reason.
    const sources = toolSources();
    expect(sources.length).toBeGreaterThan(10);
    expect(sources.some((s) => s.file === 'web-tools.ts')).toBe(true);
    expect(sources.some((s) => s.file === 'browser-tools.ts')).toBe(true);
  });

  it('would have caught the sentence that was shipped', () => {
    // The exact text `web_fetch_markdown` carried, against the same check.
    const shipped = 'Try browser_navigate to load it and browser_screenshot to read what renders.';
    const caught = RETIRED_TOOL_NAMES.filter((n) => shipped.includes(n));
    expect(caught).toEqual(['browser_navigate', 'browser_screenshot']);
  });
});
