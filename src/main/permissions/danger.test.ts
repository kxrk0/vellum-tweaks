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
