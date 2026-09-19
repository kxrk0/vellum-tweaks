import { describe, it, expect } from 'vitest';
import { parseDevServerUrls } from './dev-server-parse';

describe('parseDevServerUrls', () => {
  it('catches Vite arrow output', () => {
    expect(parseDevServerUrls('  ➜  Local:   http://localhost:5173/')).toEqual([
      'http://localhost:5173',
    ]);
  });

  it('catches Next / CRA output', () => {
    expect(parseDevServerUrls('- Local:        http://localhost:3000')).toEqual([
      'http://localhost:3000',
    ]);
  });

  it('normalizes 127.0.0.1 and 0.0.0.0 to localhost', () => {
    expect(parseDevServerUrls('ready on http://127.0.0.1:8080')).toEqual([
      'http://localhost:8080',
    ]);
    expect(parseDevServerUrls('listening http://0.0.0.0:4000')).toEqual([
      'http://localhost:4000',
    ]);
  });

  it('preserves https', () => {
    expect(parseDevServerUrls('Local:  https://localhost:5173/')).toEqual([
      'https://localhost:5173',
    ]);
  });

  it('dedupes the same server across host aliases', () => {
    const text = 'http://localhost:3000 and http://127.0.0.1:3000';
    expect(parseDevServerUrls(text)).toEqual(['http://localhost:3000']);
  });

  it('keeps distinct ports and schemes apart', () => {
    const text = 'http://localhost:3000 https://localhost:3000 http://localhost:5173';
    expect(parseDevServerUrls(text)).toEqual([
      'http://localhost:3000',
      'https://localhost:3000',
      'http://localhost:5173',
    ]);
  });

  it('skips privileged / out-of-range ports', () => {
    expect(parseDevServerUrls('http://localhost:80 http://localhost:443')).toEqual([]);
  });

  it('returns nothing for output with no server URL', () => {
    expect(parseDevServerUrls('npm warn deprecated foo@1.0.0\ncompiled ok')).toEqual([]);
  });

  it('finds several servers in one chunk', () => {
    const text = 'web http://localhost:3000\napi http://localhost:4000';
    expect(parseDevServerUrls(text)).toEqual([
      'http://localhost:3000',
      'http://localhost:4000',
    ]);
  });
});

/**
 * The IPv6 wildcard, which is what Python prints on a dual-stack machine.
 *
 * Read out of this machine's archive: the model started a server correctly,
 * through the harness, in background mode —
 *
 *   16:48:40  execute_command [start] python -m http.server 8000
 *             → Started in the background. No local URL appeared in the first 5s.
 *   16:48:46  take_screenshot http://localhost:8000
 *             → no dev server was started on port 8000 from this session
 *   16:48:52  take_screenshot http://127.0.0.1:8000     (same refusal)
 *
 * The banner was in that very first output block:
 * `Serving HTTP on :: port 8000 (http://[::]:8000/) ...`. The sniffer matched
 * `localhost`, `127.0.0.1` and `0.0.0.0` and not `[::]`, so the registry never
 * learned the port, the screenshot guard refused both spellings the model
 * tried, and it gave up on the served app and fell back to `file://` — which
 * is design mode testing a page nobody is serving.
 *
 * Machine-dependent by nature: an IPv4-only host prints `0.0.0.0` and works.
 * That is why it survived. It is the only unmatched local URL form in the
 * whole archive, four occurrences, all this one.
 */
describe('the IPv6 forms a server prints', () => {
  it('reads Python’s dual-stack banner', () => {
    expect(parseDevServerUrls('Serving HTTP on :: port 8000 (http://[::]:8000/) ...')).toEqual([
      'http://localhost:8000',
    ]);
  });

  it('reads the IPv6 loopback too', () => {
    expect(parseDevServerUrls('listening on http://[::1]:4321')).toEqual(['http://localhost:4321']);
  });

  it('keeps https, as it does for every other spelling', () => {
    expect(parseDevServerUrls('https://[::]:8443/')).toEqual(['https://localhost:8443']);
  });

  it('dedupes across spellings of the same port', () => {
    // A server that prints both forms is one server.
    expect(
      parseDevServerUrls('http://[::]:8000/ and http://127.0.0.1:8000/ and http://localhost:8000')
    ).toEqual(['http://localhost:8000']);
  });

  it('does not take a privileged or absurd port from an IPv6 mention', () => {
    expect(parseDevServerUrls('http://[::]:80/')).toEqual([]);
    expect(parseDevServerUrls('http://[::1]:99999/')).toEqual([]);
  });

  it('is not fooled by a bracketed address that is not loopback', () => {
    // A real external IPv6 host is not a dev server on this machine.
    expect(parseDevServerUrls('http://[2001:db8::1]:8000/')).toEqual([]);
  });
});
