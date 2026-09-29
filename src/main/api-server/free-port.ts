import net from 'node:net';

/**
 * A loopback port the OS says is free now, for tests that bind a real server.
 *
 * A fixed range is not free: Windows reserves blocks for Hyper-V/WinNAT
 * (`netsh interface ipv4 show excludedportrange protocol=tcp`), re-drawn at
 * boot, and a bind inside one fails with EACCES. On one machine 38373–38472
 * covered three quarters of the range `server.test.ts` used to draw from.
 */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}
