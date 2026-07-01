import { describe, it, expect } from 'vitest';
import { assertPublicHttpUrl, BlockedUrlError } from './net-guard';

describe('net-guard / assertPublicHttpUrl', () => {
  it('rejects non-http(s) schemes', async () => {
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('ftp://example.com')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('rejects loopback and unspecified literals', async () => {
    await expect(assertPublicHttpUrl('http://127.0.0.1/')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('http://0.0.0.0/')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('http://[::1]/')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('rejects the cloud metadata address', async () => {
    await expect(assertPublicHttpUrl('http://169.254.169.254/latest/meta-data/')).rejects.toBeInstanceOf(
      BlockedUrlError
    );
  });

  it('rejects RFC-1918 private ranges', async () => {
    await expect(assertPublicHttpUrl('http://10.0.0.5/')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('http://192.168.1.1/')).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHttpUrl('http://172.16.0.1/')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('rejects IPv4-mapped IPv6 loopback', async () => {
    await expect(assertPublicHttpUrl('http://[::ffff:127.0.0.1]/')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('rejects malformed URLs', async () => {
    await expect(assertPublicHttpUrl('not a url')).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it('allows a public IP literal', async () => {
    await expect(assertPublicHttpUrl('https://1.1.1.1/')).resolves.toBeInstanceOf(URL);
  });
});
