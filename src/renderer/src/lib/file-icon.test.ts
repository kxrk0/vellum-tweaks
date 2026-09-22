// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { iconForFile } from './file-icon';

/**
 * The mark on a file the answer names. What matters is that files a reader
 * groups together get the SAME mark and files they tell apart get different
 * ones — the identity of the lucide component is the only thing to assert.
 */
const mark = (p: string) => iconForFile(p).displayName ?? iconForFile(p).name;

describe('the mark a file wears', () => {
  it('gives markup the angle brackets', () => {
    expect(mark('index.html')).toBe(mark('page.vue'));
    expect(mark('index.html')).toBe(mark('icon.svg'));
  });

  it('tells a stylesheet from a script', () => {
    expect(mark('style.css')).not.toBe(mark('script.js'));
  });

  it('groups every source language under one mark', () => {
    expect(mark('agent.ts')).toBe(mark('main.py'));
    expect(mark('agent.ts')).toBe(mark('lib.rs'));
  });

  it('tells data from prose', () => {
    expect(mark('package.json')).not.toBe(mark('README.md'));
  });

  it('reads a file that is only a name', () => {
    expect(mark('Dockerfile')).toBe(mark('.env'));
    expect(mark('Makefile')).toBe(mark('build.sh'));
  });

  it('takes the basename out of a path, and ignores case', () => {
    expect(mark('src/renderer/src/App.TSX')).toBe(mark('app.tsx'));
  });

  it('says nothing it does not know', () => {
    expect(mark('weird.frx')).toBe(mark('LICENSE'));
  });

  it('is not confused by a dotted path', () => {
    expect(mark('src/v1.2/config.yaml')).toBe(mark('config.yml'));
  });
});
