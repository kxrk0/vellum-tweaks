import { describe, it, expect } from 'vitest';

import { shellEnv } from './shell-env';

/**
 * The shell must not inherit a claim about where it is running.
 *
 * Both cases below were reported from one screenshot: Claude Code in this
 * terminal refusing to save transcripts because it believed it was a child
 * session, and trying to install an editor extension because it believed it
 * was inside VS Code. Neither was that program's mistake — it read the
 * environment we handed it.
 */
describe('shellEnv', () => {
  it('drops the markers that name a host session', () => {
    const env = shellEnv({
      PATH: '/usr/bin',
      CLAUDECODE: '1',
      CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_CODE_SSE_PORT: '4711',
      VSCODE_GIT_ASKPASS_MAIN: '/x/askpass.js',
      VSCODE_INJECTION: '1',
      npm_package_name: 'vellum-code',
      npm_config_user_agent: 'npm/10',
      ELECTRON_RUN_AS_NODE: '1',
      ELECTRON_RENDERER_URL: 'http://localhost:5173',
    });

    expect(env.PATH).toBe('/usr/bin');
    for (const gone of [
      'CLAUDECODE',
      'CLAUDE_CODE_CHILD_SESSION',
      'CLAUDE_CODE_ENTRYPOINT',
      'CLAUDE_CODE_SSE_PORT',
      'VSCODE_GIT_ASKPASS_MAIN',
      'VSCODE_INJECTION',
      'npm_package_name',
      'npm_config_user_agent',
      'ELECTRON_RUN_AS_NODE',
      'ELECTRON_RENDERER_URL',
    ]) {
      expect(env).not.toHaveProperty(gone);
    }
  });

  it('names this terminal rather than the one that launched it', () => {
    const env = shellEnv({ TERM_PROGRAM: 'vscode', TERM_PROGRAM_VERSION: '1.99' });
    expect(env.TERM_PROGRAM).toBe('VellumCode');
    expect(env).not.toHaveProperty('TERM_PROGRAM_VERSION');
  });

  it("keeps the user's own configuration, including other CLAUDE_CODE_ keys", () => {
    // The prefix is deliberately NOT stripped wholesale: a person configuring
    // the tool through the environment is configuring it for their shells too.
    const env = shellEnv({
      ANTHROPIC_API_KEY: 'sk-test',
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: '8000',
      HOME: '/home/o',
      SHELL: '/bin/bash',
    });
    expect(env.ANTHROPIC_API_KEY).toBe('sk-test');
    expect(env.CLAUDE_CODE_MAX_OUTPUT_TOKENS).toBe('8000');
    expect(env.HOME).toBe('/home/o');
    expect(env.SHELL).toBe('/bin/bash');
  });

  it('lets an explicit request win over everything', () => {
    const env = shellEnv({ TERM_PROGRAM: 'vscode', COLUMNS: '80' }, { COLUMNS: '120', TERM: 'xterm-256color' });
    expect(env.COLUMNS).toBe('120');
    expect(env.TERM).toBe('xterm-256color');
  });
});
