// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { langLabel, shellPromptOf, shellLineKinds } from './code-block';

describe('langLabel', () => {
  it('writes a known grammar the way its own docs do', () => {
    expect(langLabel('typescript', 'ts')).toBe('TypeScript');
    expect(langLabel('bash', 'bash')).toBe('Bash');
    expect(langLabel('powershell', 'ps1')).toBe('PowerShell');
  });

  it('keeps a language it has no grammar for as the fence wrote it', () => {
    expect(langLabel(null, 'kotlin')).toBe('kotlin');
    expect(langLabel(null, 'cmd')).toBe('Command Prompt');
  });

  it('invents no language for a bare or plain-text fence', () => {
    expect(langLabel(null, undefined)).toBeNull();
    expect(langLabel(null, 'text')).toBeNull();
    expect(langLabel(null, '  ')).toBeNull();
  });
});

describe('shellPromptOf', () => {
  it('gives POSIX shells a $ and Windows shells a >', () => {
    expect(shellPromptOf('bash')).toBe('$');
    expect(shellPromptOf('zsh')).toBe('$');
    expect(shellPromptOf('PowerShell')).toBe('>');
    expect(shellPromptOf('cmd')).toBe('>');
  });

  it('is not a shell for code or for a bare fence', () => {
    expect(shellPromptOf('ts')).toBeNull();
    expect(shellPromptOf(undefined)).toBeNull();
    // `console` transcripts carry their own `$`; a second one would double it.
    expect(shellPromptOf('console')).toBeNull();
  });
});

describe('shellLineKinds', () => {
  it('prompts the commands of a create-next-app README and not the comments between them', () => {
    expect(shellLineKinds('npm run dev\n# or\nyarn dev\n# or\npnpm dev')).toEqual([
      'command',
      'bare',
      'command',
      'bare',
      'command',
    ]);
  });

  it('does not prompt a continued line, in either shell', () => {
    expect(shellLineKinds('docker run \\\n  -p 3000:3000 \\\n  app')).toEqual(['command', 'bare', 'bare']);
    expect(shellLineKinds('Get-ChildItem `\n  -Recurse')).toEqual(['command', 'bare']);
  });

  it('does not prompt the body of a heredoc, and resumes after it', () => {
    expect(shellLineKinds("cat <<'EOF' > .env\nPORT=3000\nEOF\nnpm start")).toEqual([
      'command',
      'bare',
      'bare',
      'command',
    ]);
  });

  it('leaves blank lines bare', () => {
    expect(shellLineKinds('npm install\n\nnpm test')).toEqual(['command', 'bare', 'command']);
  });

  it('treats a script as a program: no prompts at all', () => {
    expect(shellLineKinds('#!/usr/bin/env bash\nset -e\nnpm ci')).toEqual(['bare', 'bare', 'bare']);
    expect(shellLineKinds('for f in *.md; do\n  wc -l "$f"\ndone')).toEqual(['bare', 'bare', 'bare']);
  });

  it('reads a Windows checkout the same as a Unix one', () => {
    expect(shellLineKinds('npm ci\r\n# then\r\nnpm test')).toEqual(['command', 'bare', 'command']);
  });
});
