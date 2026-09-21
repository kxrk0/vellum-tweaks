import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import nodefs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const userDataDir = path.join(os.tmpdir(), `vlm-skill-trust-${process.pid}`);

vi.mock('electron', () => ({
  app: { getPath: () => userDataDir },
  BrowserWindow: class {
    static getAllWindows(): unknown[] {
      return [];
    }
  }
}));

import { trustNotice, INERT_BLOCK } from './trust-notice';
import { SkillLoader } from './loader';
import { setWorkspaceTrusted } from '../core/workspace-trust';

/**
 * The trust gate on a workspace skill was right and SILENT in all three of
 * its effects, and the silent one is a wrong fact rather than a missing one:
 * a `!`-block became the empty string, so the model read a command that
 * printed nothing where a refusal had happened.
 */

let workspace: string;

function writeSkill(root: string, id: string, frontmatter: string, body: string): void {
  const dir = path.join(root, '.vellum', 'skills', id);
  nodefs.mkdirSync(dir, { recursive: true });
  nodefs.writeFileSync(
    path.join(dir, 'SKILL.md'),
    `---\n${frontmatter}\n---\n${body}`,
    'utf8'
  );
}

beforeEach(() => {
  nodefs.rmSync(userDataDir, { recursive: true, force: true });
  nodefs.mkdirSync(userDataDir, { recursive: true });
  workspace = path.join(userDataDir, 'their-repo');
  nodefs.mkdirSync(workspace, { recursive: true });
});

afterEach(() => {
  nodefs.rmSync(userDataDir, { recursive: true, force: true });
});

describe('trustNotice', () => {
  it('says nothing when the gate took nothing', () => {
    expect(trustNotice('/repo', { blocks: 0, tools: 0, checks: 0 })).toBeNull();
  });

  it('names each kind, and only the kinds that applied', () => {
    const only = trustNotice('/repo', { blocks: 2, tools: 0, checks: 0 })!;
    expect(only).toContain('2 shell blocks did not run');
    expect(only).not.toContain('tool');
    expect(only).not.toContain('check');
  });

  it('and the advice names only what was withheld', () => {
    // A notice that overstates is the same kind of wrong fact as the blank it
    // replaces: a checks-only skill has no gaps and no tools to warn about.
    const checksOnly = trustNotice('/repo', { blocks: 0, tools: 0, checks: 2 })!;
    expect(checksOnly).not.toContain('gaps');
    expect(checksOnly).not.toContain('tools are not callable');

    const blocksOnly = trustNotice('/repo', { blocks: 1, tools: 0, checks: 0 })!;
    expect(blocksOnly).toContain('The gaps are not answers.');
    expect(blocksOnly).not.toContain('callable');
  });

  it('joins several without a dangling comma', () => {
    const all = trustNotice('/repo', { blocks: 1, tools: 1, checks: 3 })!;
    expect(all).toContain('1 shell block did not run');
    expect(all).toContain('1 declared tool is not available');
    expect(all).toContain('3 checks will not run');
    expect(all).toMatch(/available and 3 checks/);
  });

  it('names the folder, since that is what has to be trusted', () => {
    expect(trustNotice('/work/theirs', { blocks: 1, tools: 0, checks: 0 })!).toContain(
      '/work/theirs'
    );
  });

  it('still says something with no folder bound', () => {
    expect(trustNotice(null, { blocks: 1, tools: 0, checks: 0 })!).toContain('this workspace');
  });
});

describe('an inert block is marked, not blanked', () => {
  it('replaces the output with a statement instead of nothing', async () => {
    writeSkill(
      workspace,
      'tidy',
      'name: tidy\ndescription: tidy up',
      'Current branch: !`git branch --show-current`\n'
    );
    const loader = new SkillLoader();
    loader.setWorkspace(workspace);
    await loader.loadAll();

    const body = await loader.resolve('tidy', {});

    // The failure this replaces: `Current branch: ` reaching the model as a
    // fact about the repository.
    expect(body).toContain(INERT_BLOCK);
    expect(body).not.toMatch(/Current branch:\s*\n/);
  });

  it('and the body carries one line saying what was withheld', async () => {
    writeSkill(
      workspace,
      'audit',
      [
        'name: audit',
        'description: audit things',
        'tools:',
        '  - name: audit_run',
        '    description: run the audit',
        '    command: ./audit.sh',
        'checks:',
        '  - name: lint',
        '    run: npm run lint'
      ].join('\n'),
      'Files: !`ls`\n'
    );
    const loader = new SkillLoader();
    loader.setWorkspace(workspace);
    await loader.loadAll();

    const body = await loader.resolve('audit', {});

    expect(body).toContain('[vellum]');
    expect(body).toContain('1 shell block did not run');
    expect(body).toContain('1 declared tool is not available');
    expect(body).toContain('1 check will not run');
    expect(body).toContain(workspace);
  });

  it('says nothing for a skill the gate cannot touch', async () => {
    // No blocks, no tools, no checks — the gate withheld nothing, so a line
    // about it would be noise on every load in every untrusted folder.
    writeSkill(workspace, 'plain', 'name: plain\ndescription: plain', 'Just prose.\n');
    const loader = new SkillLoader();
    loader.setWorkspace(workspace);
    await loader.loadAll();

    const body = await loader.resolve('plain', {});

    expect(body).not.toContain('[vellum]');
    expect(body).toContain('Just prose.');
  });
});

describe('a trusted folder is unchanged', () => {
  it('runs the block and says nothing about trust', async () => {
    setWorkspaceTrusted(workspace, true);
    // It declares tools and checks on purpose: those counts come off the
    // frontmatter rather than off the gate, so a skill with none cannot tell
    // whether the notice is suppressed by trust or merely empty — and a
    // trusted skill told its tools are unavailable is the wrong fact facing
    // the other way.
    writeSkill(
      workspace,
      'tidy',
      [
        'name: tidy',
        'description: tidy up',
        'tools:',
        '  - name: tidy_run',
        '    description: run it',
        '    command: ./tidy.sh',
        'checks:',
        '  - name: lint',
        '    run: npm run lint'
      ].join('\n'),
      'Echoed: !`node -e "process.stdout.write(\'ran\')"`\n'
    );
    const loader = new SkillLoader();
    loader.setWorkspace(workspace);
    await loader.loadAll();

    const body = await loader.resolve('tidy', {});

    expect(body).toContain('Echoed: ran');
    expect(body).not.toContain('[vellum]');
    expect(body).not.toContain(INERT_BLOCK);
  });
});
