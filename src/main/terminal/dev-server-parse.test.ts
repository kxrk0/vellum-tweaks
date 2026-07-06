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
