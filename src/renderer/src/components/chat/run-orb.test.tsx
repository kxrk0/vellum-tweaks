// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { orbStateFor, orbThemeFor } from './RunOrb';
import type { ToolCallView } from '@/stores/chat';

/**
 * The orb is the one moving thing in a run, so what it shows is a claim about
 * what is happening right now — not a summary of what the run has done.
 */

const call = (
  name: string,
  status: ToolCallView['status'] = 'done'
): ToolCallView =>
  ({ id: name, name, status, input: {}, finalInput: {} }) as unknown as ToolCallView;

describe('orbStateFor', () => {
  it('shows nothing for a run that is not live', () => {
    expect(orbStateFor([call('read_file')], false)).toBeNull();
  });

  it('but live with no calls yet is still live, and says so generically', () => {
    // This asserted `null` while ExploreGroup was the only caller, where a
    // run always has members. The session-opening state asks for exactly
    // this case — live, with nothing yet to characterise — and answering
    // null there gave the caller an empty box where it had asked for a
    // mark, which is the one answer a live indicator must not give.
    expect(orbStateFor([], true)).toBe('working');
  });

  it('follows the call IN FLIGHT, not the first or the loudest', () => {
    // A stretch that reads two files and then writes one is writing, and the
    // mark has to say so while it happens.
    const state = orbStateFor(
      [call('read_file'), call('read_file'), call('write_to_file', 'running')],
      true
    );
    expect(state).toBe('composing');
  });

  it('takes the LAST pending call when several are', () => {
    const state = orbStateFor(
      [call('read_file', 'running'), call('execute_command', 'pending')],
      true
    );
    expect(state).toBe('working');
  });

  it('falls back to the last call when nothing is pending', () => {
    // `live` comes from the run, which counts a call as live a beat before the
    // status lands; with nothing pending the last call is what the eye was
    // last told.
    expect(orbStateFor([call('write_to_file'), call('search_files')], true)).toBe('searching');
  });

  it('gives the three read-shaped classes one gesture', () => {
    for (const name of ['read_file', 'search_files', 'list_files']) {
      expect(orbStateFor([call(name, 'running')], true)).toBe('searching');
    }
  });

  it('answers for a tool it has never heard of rather than blanking', () => {
    // `runClass` answers `other` for anything unmapped — an MCP tool, a plugin
    // tool, a skill tool — and a live run with no mark would read as settled.
    expect(orbStateFor([call('mcp__probe__ping', 'running')], true)).toBe('working');
  });
});

describe('orbThemeFor', () => {
  /**
   * The orb shipped with `theme="auto"` and was INVISIBLE (user screenshot
   * 2026-09-22). `auto` looks for `data-theme="dark|light"` or a `dark`/`light`
   * class on an ancestor and otherwise falls back to the OS
   * `prefers-color-scheme` — and `appearance.ts` DELETES the attribute for this
   * app's dark theme, which is the bare `:root`. So on a machine whose OS is
   * light, the orb painted dark ink onto `#101010`.
   */
  it('reads the absent attribute as this app\'s DARK theme, not as the OS', () => {
    expect(orbThemeFor(undefined)).toBe('dark');
    expect(orbThemeFor('')).toBe('dark');
  });

  it('gives high contrast light ink too — its background is #000000', () => {
    // `auto` did not recognise `hc` either, so it reached the OS fallback from
    // the other side.
    expect(orbThemeFor('hc')).toBe('dark');
  });

  it('and only `light` is light', () => {
    expect(orbThemeFor('light')).toBe('light');
  });
});
