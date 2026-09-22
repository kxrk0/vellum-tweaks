// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { formatCrashes, firstOwnFrame, CRASH_LIST_CAP } from './crash-report';
import type { CrashReport } from '@shared/types';

const NOW = 1_700_000_000_000;

const crash = (over: Partial<CrashReport> = {}): CrashReport => ({
  id: Math.random().toString(16).slice(2),
  ts: NOW - 60_000,
  source: 'renderer',
  type: 'react',
  message: 'Cannot read properties of undefined (reading map)',
  ...over,
});

describe('the crash list', () => {
  it('says the log is empty rather than printing an empty heading', () => {
    const out = formatCrashes([], NOW);
    expect(out).toMatch(/Nothing recorded/);
    expect(out).toContain('crashes.jsonl');
  });

  it('puts the newest first, because that is the one being asked about', () => {
    const out = formatCrashes(
      [
        crash({ ts: NOW - 3 * 3600_000, message: 'older' }),
        crash({ ts: NOW - 30_000, message: 'newest' }),
      ],
      NOW
    );
    expect(out.indexOf('newest')).toBeLessThan(out.indexOf('older'));
  });

  it('dates each one in a unit a person reads', () => {
    const out = formatCrashes(
      [
        crash({ ts: NOW - 30_000 }),
        crash({ ts: NOW - 20 * 60_000 }),
        crash({ ts: NOW - 5 * 3600_000 }),
        crash({ ts: NOW - 3 * 24 * 3600_000 }),
      ],
      NOW
    );
    expect(out).toContain('30s ago');
    expect(out).toContain('20m ago');
    expect(out).toContain('5h ago');
    expect(out).toContain('3d ago');
  });

  it('names the source and the kind, which is what separates two identical messages', () => {
    const out = formatCrashes([crash({ source: 'main', type: 'rejection' })], NOW);
    expect(out).toContain('main');
    expect(out).toContain('rejection');
  });

  it('caps the list and says how many it left out', () => {
    const many = Array.from({ length: CRASH_LIST_CAP + 5 }, (_, i) =>
      crash({ ts: NOW - i * 1000, message: `boom ${i}` })
    );
    const out = formatCrashes(many, NOW);
    expect(out).toContain(`# Crashes (${CRASH_LIST_CAP + 5})`);
    expect(out).toContain('and 5 older');
    expect(out).not.toContain(`boom ${CRASH_LIST_CAP + 1}`);
  });

  it('flattens a multi-line message instead of breaking the list', () => {
    const out = formatCrashes([crash({ message: 'line one\n  line two' })], NOW);
    expect(out).toContain('line one line two');
  });
});

describe('the frame worth showing', () => {
  it('skips the library and the runtime, and takes the app\'s own code', () => {
    const stack = [
      'Error: boom',
      '    at Object.next (node:internal/process/task_queues:95:5)',
      '    at flush (C:/app/node_modules/react-dom/cjs/react-dom.js:12:3)',
      '    at ChatTimeline (C:/app/src/renderer/src/components/chat/ChatTimeline.tsx:88:19)',
    ].join('\n');
    expect(firstOwnFrame(stack)).toContain('ChatTimeline.tsx:88');
  });

  it('answers null when there is no stack at all', () => {
    expect(firstOwnFrame(undefined)).toBeNull();
    expect(firstOwnFrame('Error: boom')).toBeNull();
  });

  it('answers null rather than a library frame when the app is not in the stack', () => {
    expect(firstOwnFrame('Error\n    at x (C:/app/node_modules/vite/dist/x.js:1:1)')).toBeNull();
  });
});
