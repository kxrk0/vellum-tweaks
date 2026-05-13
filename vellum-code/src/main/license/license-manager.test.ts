import { describe, it, expect, vi } from 'vitest';
import { LicenseManager } from './license-manager';

// electron is not available in a node test environment
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/vellum-test' },
}));

describe('LicenseManager', () => {
  it('returns free tier when no license is loaded', () => {
    const m = new LicenseManager();
    expect(m.getTier()).toBe('free');
    expect(m.getStatus().payload).toBeNull();
  });

  it('rejects malformed activation tokens', async () => {
    const m = new LicenseManager();
    const result = await m.activate('not-a-real-token');
    expect(result.ok).toBe(false);
  });

  // Real activation test would mock fs.writeFile — skip for now to avoid coupling to electron app.getPath
});
