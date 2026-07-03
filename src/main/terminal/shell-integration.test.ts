import { describe, expect, it } from 'vitest';
import { withShellIntegration } from './manager';

describe('withShellIntegration', () => {
  it('injects PROMPT_COMMAND + PS0 for bash without touching args', () => {
    const { args, env } = withShellIntegration('C:\\Git\\bin\\bash.exe', ['--login', '-i'], {});
    expect(args).toEqual(['--login', '-i']);
    expect(env['VELLUM_SHELL_INTEGRATION']).toBe('1');
    expect(env['PROMPT_COMMAND']).toContain(']133;D;%s');
    expect(env['PROMPT_COMMAND']).toContain(']133;A');
    expect(env['PS0']).toContain(']133;C');
  });

  it('never overwrites a user PROMPT_COMMAND or PS0', () => {
    const { env } = withShellIntegration('/bin/bash', [], {
      PROMPT_COMMAND: 'history -a',
      PS0: 'mine',
    });
    expect(env['PROMPT_COMMAND']).toBe('history -a');
    expect(env['PS0']).toBe('mine');
  });

  it('is idempotent for bash (second pass is a no-op)', () => {
    const first = withShellIntegration('/usr/bin/bash', [], {});
    const second = withShellIntegration('/usr/bin/bash', [], first.env);
    expect(second.env).toEqual(first.env);
  });

  it('wraps the PowerShell prompt only when spawned with no user args', () => {
    const bare = withShellIntegration('powershell.exe', [], {});
    expect(bare.args[0]).toBe('-NoExit');
    expect(bare.args[1]).toBe('-Command');
    expect(bare.args[2]).toContain(']133;D;');
    expect(bare.args[2]).toContain(']133;B');

    const custom = withShellIntegration('pwsh.exe', ['-NoProfile'], {});
    expect(custom.args).toEqual(['-NoProfile']);
  });

  it('leaves other shells untouched', () => {
    const { args, env } = withShellIntegration('cmd.exe', [], { PATH: 'x' });
    expect(args).toEqual([]);
    expect(env).toEqual({ PATH: 'x' });
  });
});
