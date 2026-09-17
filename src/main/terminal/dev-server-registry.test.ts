import { describe, it, expect } from 'vitest';
import { DevServerRegistry, DEV_SERVER_TTL_MS } from './dev-server-registry';

/**
 * The list of running dev servers goes into the system prompt on every turn,
 * and the agent acts on it — it navigates there and screenshots the page. A URL
 * that is on the list and not being served costs a turn and a confusing answer.
 *
 * It used to be kept by time alone: thirty minutes from the last sighting,
 * whether or not the process that printed it was still alive.
 */
describe('DevServerRegistry', () => {
  it('lists a URL the moment it is seen', () => {
    const r = new DevServerRegistry();
    r.note('http://localhost:5173', 's1');
    expect(r.list()).toEqual(['http://localhost:5173']);
  });

  it('forgets a URL when the session serving it exits', () => {
    const r = new DevServerRegistry();
    r.note('http://localhost:5173', 's1');
    r.forgetSession('s1');
    expect(r.list()).toEqual([]);
  });

  it('keeps a URL while ANY session that printed it is still open', () => {
    // A dev server prints its URL; a second terminal later echoes it. The echo
    // ending must not take the live server down with it.
    const r = new DevServerRegistry();
    r.note('http://localhost:5173', 'server');
    r.note('http://localhost:5173', 'echo');
    r.forgetSession('echo');
    expect(r.list()).toEqual(['http://localhost:5173']);
    r.forgetSession('server');
    expect(r.list()).toEqual([]);
  });

  it('an unrelated session exiting changes nothing', () => {
    const r = new DevServerRegistry();
    r.note('http://localhost:5173', 's1');
    r.forgetSession('s2');
    expect(r.list()).toEqual(['http://localhost:5173']);
  });

  it('still drops a URL that has simply gone quiet — the server died in place', () => {
    // The other way a dev server dies: the session lives on and the server
    // inside it stops answering. Nothing here can observe that, so the clock
    // stays as the backstop.
    const r = new DevServerRegistry();
    r.note('http://localhost:5173', 's1');
    expect(r.list(Date.now() + DEV_SERVER_TTL_MS + 1)).toEqual([]);
  });

  it('orders by most recent sighting, not by insertion', () => {
    const r = new DevServerRegistry();
    r.note('http://localhost:3000', 'a');
    r.note('http://localhost:5173', 'b');
    // 3000 speaks again and becomes the freshest.
    r.note('http://localhost:3000', 'a');
    expect(r.list()[0]).toBe('http://localhost:3000');
  });

  it('a re-sighting refreshes the clock', () => {
    const r = new DevServerRegistry();
    r.note('http://localhost:5173', 's1');
    const nearDeath = Date.now() + DEV_SERVER_TTL_MS - 1;
    expect(r.list(nearDeath)).toEqual(['http://localhost:5173']);
    r.note('http://localhost:5173', 's1', nearDeath);
    expect(r.list(nearDeath + 1000)).toEqual(['http://localhost:5173']);
  });
});
