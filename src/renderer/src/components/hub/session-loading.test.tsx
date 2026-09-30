import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { useChat } from '@/stores/chat';
import { HubCenter } from './HubCenter';

vi.mock('../ChatTimeline', () => ({ ChatTimeline: () => <div data-testid="timeline" /> }));
vi.mock('../ChatInput', () => ({ ChatInput: () => <div data-testid="composer" /> }));
vi.mock('../terminal/TerminalPanel', () => ({ TerminalPanel: () => null }));

/**
 * Opening a session is three steps and only the middle one painted.
 *
 * `openChatSession` rebinds the workspace, reads the transcript (~5ms of
 * SQLite) and then calls `switch`, which rebuilds the agent and can take
 * 200ms+ when a key check round-trips DPAPI. Painting between the second and
 * the third showed the conversation and let the rest of it arrive underneath
 * — a card appearing below what the reader was already reading (user
 * screenshot, 2026-09-22).
 *
 * The centre column waits now. What it must NOT do is wait on a clock: the
 * loading guidance says not to leave long waits unexplained and not to apply
 * one timing threshold to every operation, and a spinner with a floor of its
 * own would make every switch slower than the work it is covering.
 */
describe('the centre column while a session opens', () => {
  beforeEach(() => {
    useChat.setState({ sessionLoading: false, turns: [], toolCalls: {}, workspaceRoot: null });
  });

  it('hides the transcript AND the composer, and stands the mark in the middle', () => {
    useChat.setState({ sessionLoading: true });
    render(<HubCenter />);
    expect(screen.queryByTestId('timeline')).toBeNull();
    expect(screen.queryByTestId('composer')).toBeNull();
    expect(document.querySelector('.vlm-hub-loading')).not.toBeNull();
    expect(document.querySelector('.vlm-opening-mark')).not.toBeNull();
  });

  // The canvas orb is drawn by this thread's requestAnimationFrame, and this
  // thread is the one busy opening the session: it showed one frame and held
  // it (user screenshot 2026-09-30). The mark must turn on the compositor.
  it('turns without the page thread: no canvas, and a keyframe that only transforms', () => {
    useChat.setState({ sessionLoading: true });
    render(<HubCenter />);
    expect(document.querySelector('.vlm-hub-loading canvas')).toBeNull();
    const css = readFileSync(join(__dirname, '../../styles/globals.css'), 'utf8');
    const frames = /@keyframes vlm-opening-turn \{(.*)\}/.exec(css)?.[1] ?? '';
    expect(frames).toMatch(/transform:/);
    expect(frames.replace(/transform:[^;}]*/g, '')).not.toMatch(/[a-z-]+\s*:/);
    expect(css).toMatch(/\.vlm-opening-mark \{[^}]*animation: vlm-opening-turn/);
  });

  it('and says it is busy, for a reader who cannot see the motion', () => {
    useChat.setState({ sessionLoading: true });
    render(<HubCenter />);
    const box = document.querySelector('.vlm-hub-loading')!;
    expect(box.getAttribute('role')).toBe('status');
    expect(box.getAttribute('aria-busy')).toBe('true');
  });

  it('gives the column back the moment the session is there', () => {
    useChat.setState({ sessionLoading: false });
    render(<HubCenter />);
    expect(document.querySelector('.vlm-hub-loading')).toBeNull();
    expect(screen.queryByTestId('composer')).not.toBeNull();
  });

  it('and the welcome is not the loading state either', () => {
    // An empty session still gets its composer — the wait is about OPENING
    // one, not about having nothing in it.
    useChat.setState({ sessionLoading: false, turns: [] });
    render(<HubCenter />);
    expect(document.querySelector('.vlm-hub-loading')).toBeNull();
    expect(screen.queryByTestId('composer')).not.toBeNull();
  });
});
