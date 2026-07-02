import { describe, expect, it } from 'vitest';
import { addedDiffLines, scanStagedDiffForSecrets } from './diff-scan';

const FAKE_GH_TOKEN = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const FAKE_AWS_KEY = 'AKIA' + 'IOSFODNN7EXAMPLE';

describe('addedDiffLines', () => {
  it('keeps added lines, drops removed/context/header lines', () => {
    const diff = [
      'diff --git a/x.ts b/x.ts',
      '--- a/x.ts',
      '+++ b/x.ts',
      '@@ -1,3 +1,4 @@',
      ' context line',
      '-const removed = 1;',
      '+const added = 2;',
      '+const more = 3;',
    ].join('\n');
    expect(addedDiffLines(diff)).toBe('const added = 2;\nconst more = 3;');
  });

  it('reassembles multi-line additions (PEM across lines)', () => {
    const diff = [
      '+-----BEGIN PRIVATE KEY-----',
      '+MIIEvQIBADANBg',
      '+-----END PRIVATE KEY-----',
    ].join('\n');
    expect(addedDiffLines(diff)).toContain('BEGIN PRIVATE KEY');
    expect(scanStagedDiffForSecrets(diff).hits.some((h) => h.kind === 'private-key')).toBe(true);
  });
});

describe('scanStagedDiffForSecrets', () => {
  it('passes a clean diff', () => {
    const res = scanStagedDiffForSecrets('+const port = 3000;\n+// no secrets here');
    expect(res.hits).toEqual([]);
    expect(res.message).toBe('');
  });

  it('blocks an added GitHub token and never echoes it fully', () => {
    const res = scanStagedDiffForSecrets(`+const token = "${FAKE_GH_TOKEN}";`);
    expect(res.hits).toHaveLength(1);
    expect(res.hits[0]!.kind).toBe('token');
    expect(res.message).toContain('Commit blocked');
    expect(res.message).not.toContain(FAKE_GH_TOKEN);
  });

  it('blocks an added AWS key', () => {
    const res = scanStagedDiffForSecrets(`+AWS_KEY = '${FAKE_AWS_KEY}'`);
    expect(res.hits.some((h) => h.kind === 'aws')).toBe(true);
  });

  it('ignores a secret that only appears in REMOVED lines', () => {
    const res = scanStagedDiffForSecrets(`-const token = "${FAKE_GH_TOKEN}";\n+const token = process.env.GH_TOKEN;`);
    expect(res.hits).toEqual([]);
  });

  it('does not block on generic env assignments (false-positive class)', () => {
    const res = scanStagedDiffForSecrets('+DEBUG=true\n+NODE_ENV=production');
    expect(res.hits).toEqual([]);
  });
});
