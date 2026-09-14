import { describe, it, expect } from 'vitest';
import { branchSlug } from './branch-name';

describe('branchSlug', () => {
  it('cuts on a word boundary, never mid-word', () => {
    // The subject that produced the real branch this fixes.
    const slug = branchSlug('Add DNA config file and test plan document for the loader');
    expect(slug).toBe('add-dna-config-file-and-test-plan');
    expect(slug.endsWith('-')).toBe(false);
    expect(slug.length).toBeLessThanOrEqual(40);
  });

  it('leaves a subject that already fits exactly as it is', () => {
    expect(branchSlug('fix the login redirect')).toBe('fix-the-login-redirect');
  });

  it('collapses punctuation and trims the edges', () => {
    expect(branchSlug('feat(auth): add PKCE!')).toBe('feat-auth-add-pkce');
  });

  it('falls back rather than producing an empty ref', () => {
    expect(branchSlug('  —  ')).toBe('change');
    expect(branchSlug('', 'checkpoint')).toBe('checkpoint');
  });

  it('hard-cuts a single word longer than the budget — there is no boundary to find', () => {
    const slug = branchSlug('a'.repeat(60));
    expect(slug.length).toBe(40);
  });
});
