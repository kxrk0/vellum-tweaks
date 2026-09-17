import { describe, it, expect, vi, afterEach } from 'vitest';

/**
 * The suggestion has to be written for the shell the terminal actually opens.
 *
 * `win32` was read as `Windows (PowerShell)` here, and the hint that followed
 * told the model to prefer `Get-ChildItem` and `$null`. But `resolveShell`
 * opens Git Bash on Windows whenever Git for Windows is installed — which is
 * the common setup — so every suggestion on this machine was written for a
 * shell that was not on screen. It is the same trap that had a model type
 * `2>nul` into Git Bash and create a FILE called `nul` in the user's
 * repository (2026-09-14), one layer up.
 */

const dialect = vi.hoisted(() => ({ value: 'bash' as 'bash' | 'powershell' | null }));

vi.mock('./manager', () => ({
  agentShellDialect: () => dialect.value,
}));

const realPlatform = process.platform;

function onPlatform(p: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: p, configurable: true });
}

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true });
});

const { suggestSystem, explainSystem } = await import('./ai-helper');

describe('terminal-ai shell dialect', () => {
  it('names Git Bash when that is what Windows opens', () => {
    onPlatform('win32');
    dialect.value = 'bash';
    const prompt = suggestSystem();
    expect(prompt).toContain('Windows (Git Bash)');
    expect(prompt).toContain('/dev/null');
    expect(prompt).not.toContain('Get-ChildItem');
  });

  it('names PowerShell when Git for Windows is absent', () => {
    onPlatform('win32');
    dialect.value = 'powershell';
    const prompt = suggestSystem();
    expect(prompt).toContain('Windows (PowerShell)');
    expect(prompt).toContain('Get-ChildItem');
  });

  it('falls back to a shell rather than to silence when nothing resolves', () => {
    // agentShellDialect answers null only on a platform with no candidate at
    // all. A label is still owed — an unlabelled prompt is how a model reaches
    // for cmd.exe.
    onPlatform('win32');
    dialect.value = null;
    expect(suggestSystem()).toContain('Windows (Git Bash)');
  });

  it('carries the same shell into the error explainer', () => {
    onPlatform('win32');
    dialect.value = 'bash';
    expect(explainSystem()).toContain('Windows (Git Bash)');
  });

  it('keeps the POSIX labels', () => {
    onPlatform('darwin');
    expect(suggestSystem()).toContain('macOS (zsh)');
    onPlatform('linux');
    expect(suggestSystem()).toContain('Linux (bash)');
  });

  it('never tells the model to run the command itself', () => {
    onPlatform('win32');
    dialect.value = 'bash';
    // The door types the command onto the prompt line; the user presses Enter.
    expect(suggestSystem()).toContain('the user presses Enter');
  });
});
