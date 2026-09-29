import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { previewPlan } from './task-preview';

/** What a task's preview would run, read from its own worktree. */

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vlm-preview-plan-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const manifest = (scripts: Record<string, string>) => fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts }));

describe('previewPlan', () => {
  it('runs the dev script before start or preview', async () => {
    manifest({ start: 'node server.js', dev: 'vite', preview: 'vite preview' });
    fs.mkdirSync(path.join(dir, 'node_modules'));
    expect(await previewPlan(dir)).toEqual({ ok: true, command: 'npm run dev' });
  });

  it('falls back to start, then preview', async () => {
    manifest({ preview: 'vite preview', build: 'vite build' });
    fs.mkdirSync(path.join(dir, 'node_modules'));
    expect(await previewPlan(dir)).toEqual({ ok: true, command: 'npm run preview' });
  });

  it('names what is missing: a package.json, a script, or the install', async () => {
    expect(await previewPlan(dir)).toMatchObject({ ok: false, reason: /package\.json/ });
    manifest({ build: 'tsc' });
    expect(await previewPlan(dir)).toMatchObject({ ok: false, reason: /no dev, start, preview script/ });
    manifest({ dev: 'vite' });
    expect(await previewPlan(dir)).toMatchObject({ ok: false, reason: /no node_modules.*env\.yaml/ });
  });
});
