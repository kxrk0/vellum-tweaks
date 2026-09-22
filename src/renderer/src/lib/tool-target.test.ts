// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { peekPathOf } from './tool-target';
import type { ToolCallView } from '@/stores/chat';

/**
 * Which activity row opens a file.
 *
 * A tool row no longer carries a disclosure (user call 2026-09-21: rows are
 * basic indicators, no expansion, no body), so the one thing left for a click
 * to do is the one `explore-tools.ts` already named in its own doc — "a human
 * who wants the file opens the peek from the row instead". `ExploreLineCard`
 * had exactly this rule and only explore-class calls ever reached it.
 *
 * The narrowing that is NOT parity: `list_files` and `search_files` take a
 * `path` that is a DIRECTORY they start from, and peeking one opens nothing.
 * A dead click costs more than the affordance it offers, so those rows stay
 * plain text.
 */

const call = (over: Partial<ToolCallView> = {}): ToolCallView =>
  ({
    id: 't1',
    name: 'read_file',
    status: 'success',
    createdAt: 0,
    finalInput: { path: 'src/app.ts' },
    ...over,
  }) as ToolCallView;

describe('peekPathOf', () => {
  it('answers the path a file tool names', () => {
    expect(peekPathOf(call())).toBe('src/app.ts');
  });

  it('covers the write tools, which is where a reader most wants the file', () => {
    expect(peekPathOf(call({ name: 'write_to_file' }))).toBe('src/app.ts');
    expect(peekPathOf(call({ name: 'replace_in_file' }))).toBe('src/app.ts');
  });

  it('says nothing while the call is still running', () => {
    // The path is on the INPUT, which streams — a click mid-write would open
    // whatever prefix had arrived.
    expect(peekPathOf(call({ status: 'running' }))).toBeNull();
    expect(peekPathOf(call({ status: 'pending' }))).toBeNull();
  });

  it('says nothing for a tool that carries no path', () => {
    expect(peekPathOf(call({ name: 'execute_command', finalInput: { command: 'npm test' } }))).toBeNull();
  });

  it('says nothing for a directory-rooted path', () => {
    // `list_files` and `search_files` take the folder they start FROM.
    expect(peekPathOf(call({ name: 'list_files', finalInput: { path: 'src' } }))).toBeNull();
    expect(
      peekPathOf(call({ name: 'search_files', finalInput: { path: 'src', regex: 'x' } }))
    ).toBeNull();
  });

  it('says nothing for an empty or non-string path', () => {
    expect(peekPathOf(call({ finalInput: { path: '' } }))).toBeNull();
    expect(peekPathOf(call({ finalInput: { path: 42 } as never }))).toBeNull();
    expect(peekPathOf(call({ finalInput: undefined }))).toBeNull();
  });

  it('still answers for a failed call', () => {
    // The file is exactly what a reader wants after a failed edit.
    expect(peekPathOf(call({ status: 'error', isError: true }))).toBe('src/app.ts');
  });

  it('answers for retired file-tool names, so archived transcripts still click', () => {
    expect(peekPathOf(call({ name: 'multi_edit_file' }))).toBe('src/app.ts');
    expect(peekPathOf(call({ name: 'create_file' }))).toBe('src/app.ts');
  });

  it('says nothing for a tool this app has never heard of', () => {
    // An MCP tool's `path` is its own business and may not be a workspace file.
    expect(peekPathOf(call({ name: 'mcp__x__fetch' }))).toBeNull();
  });
});
