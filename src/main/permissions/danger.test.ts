import { describe, it, expect } from 'vitest';
import { classifyDanger } from './danger';

describe('classifyDanger — catches catastrophe-class commands', () => {
  it.each([
    'rm -rf /',
    'rm -rf ./dist && npm run build',
    'rm -fr node_modules',
    'rmdir /s /q build',
    'del /f /s /q C:\\temp',
    'Remove-Item -Recurse -Force .\\out',
    'Remove-Item -Force -Recurse $env:TEMP',
    'git push --force origin main',
    'git push -f',
    'git push --force-with-lease',
    'git reset --hard HEAD~3',
    'git clean -fdx',
    'git checkout -- .',
    'git branch -D feature/x',
    'psql -c "DROP TABLE users;"',
    'mysql -e "TRUNCATE TABLE logs"',
    'mkfs.ext4 /dev/sdb1',
    'format c:',
    'dd if=/dev/zero of=/dev/sda',
    'chmod -R 777 .',
    'chown -R nobody:nogroup /srv',
    'npm publish',
  ])('%s', (cmd) => {
    expect(classifyDanger(cmd)).not.toBeNull();
  });
});

describe('classifyDanger — leaves routine work alone', () => {
  it.each([
    'rm package-lock.json',
    'rm -r --help',
    'git push origin main',
    'git reset HEAD~1',
    'git reset --soft HEAD~1',
    'git clean -n',
    'git checkout -- src/app.ts',
    'git branch -d merged-branch',
    'npm run build',
    'npm install',
    'echo "DROP by the office"',
    'grep -r "format" src/',
    'node scripts/dd-report.mjs',
    'chmod +x script.sh',
    '',
  ])('%s', (cmd) => {
    expect(classifyDanger(cmd)).toBeNull();
  });
});

/**
 * The same catastrophe, spelled the other ordinary ways.
 *
 * The gate exists for commands whose blast radius justifies a confirmation
 * EVEN in bypass-permissions mode. Its rm pattern wanted recursive and force
 * in ONE flag token — `-rf` or `-fr` — so five ordinary spellings of the same
 * command walked past it:
 *
 *   rm -r -f x      rm -f -r x      rm -r --force x
 *   rm --recursive --force x        rm --force --recursive x
 *
 * Measured against the gate before the fix: 5 of 24 catastrophe-class lines
 * missed, every one of them this shape.
 *
 * The threshold is unchanged: BOTH recursive and force. `rm -r` on its own
 * still passes quietly, the way it did, because this list is deliberately
 * narrow — a chatty gate teaches the user to click through it.
 */
describe('rm with recursive and force, however they are spelled', () => {
  for (const command of [
    'rm -rf /',
    'rm -fr /tmp/x',
    'rm -r -f /tmp/x',
    'rm -f -r /tmp/x',
    'rm --recursive --force /tmp/x',
    'rm --force --recursive /tmp/x',
    'rm -r --force /tmp/x',
    'sudo rm -r -f /',
    'npm test && rm -r -f /tmp/x',
    '/usr/bin/rm -r -f /tmp/x',
  ]) {
    it(`catches ${command}`, () => {
      expect(classifyDanger(command)).toMatch(/recursive force delete/);
    });
  }

  for (const command of [
    'rm file.txt',
    'rm -i file.txt',
    'rm -r /tmp/x',
    'rm -f /tmp/x',
    'grep -rf patterns.txt .',
    // Another command's flags are not this one's: reading them from the
    // whole line turns a harmless delete into a confirmation prompt.
    'grep -rf patterns.txt . && rm file.txt',
    'tar -xzf a.tgz && rm a.tgz',
    'confirm -rf',
  ]) {
    it(`stays quiet for ${command}`, () => {
      expect(classifyDanger(command)).toBeNull();
    });
  }
});
