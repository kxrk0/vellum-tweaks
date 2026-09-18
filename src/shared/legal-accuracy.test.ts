import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * The privacy policy is a claim about what this code does.
 *
 * It is the one document on the site that can be wrong in a way that costs
 * something, and the usual way it goes wrong is not malice — it is that the
 * code grows a new outbound request and nobody edits a file in `site/content`.
 * Audited on 2026-09-18, the published policy said keys are held in the
 * operating system's own encryption (true of the desktop app, false of the
 * CLI, which writes plain JSON), described crash reporting as something you
 * switch on (there is no upload path at all), listed what the account stores
 * without the OAuth tokens the adapter keeps or the activity history the
 * schema defines, and never mentioned that the app calls our update server
 * every five minutes.
 *
 * So the facts that can be checked mechanically are checked here. This cannot
 * prove the policy is complete — no test can — but it fails when one of the
 * things it already says stops being true, and it fails while the controller
 * has no name.
 */
const ROOT = path.resolve(__dirname, '..', '..');
const read = (p: string): string => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LEGAL = read('site/content/legal.ts');

describe('the controller is named', () => {
  it('has a real name, not the placeholder', () => {
    // GDPR Art. 13(1)(a) and KVKK Art. 10 both want a name before anything is
    // collected. An unfinished identity must not reach the published site.
    expect(
      LEGAL,
      'site/content/legal.ts still carries CONTROLLER.name = REPLACE_ME — put the operator’s real name there'
    ).not.toContain('REPLACE_ME');
  });

  it('says where the operator and the server are', () => {
    expect(LEGAL).toMatch(/country:\s*'[^']+'/);
  });
});

describe('what the policy says about keys matches the two stores', () => {
  it('names safeStorage for the desktop app, which is what the app uses', () => {
    expect(read('src/main/secrets.ts')).toContain('safeStorage');
    expect(LEGAL).toContain('safeStorage');
  });

  it('admits the CLI writes a plain file, because it does', () => {
    const cli = read('src/cli/bridge/secret-store.ts');
    expect(cli).toContain("'secrets.json'");
    expect(cli).toContain('0o600');
    // The policy must not claim OS encryption without the exception.
    expect(LEGAL).toContain('~/.vellum/cli/secrets.json');
    expect(LEGAL).toMatch(/plain JSON file/i);
  });
});

describe('what the app sends on its own is disclosed', () => {
  it('discloses the update check, and at the interval the code uses', () => {
    const boot = read('src/main/index.ts');
    expect(boot).toContain('const AUTO_CHECK_INTERVAL_MS = 5 * 60 * 1000;');
    expect(LEGAL).toMatch(/every five minutes/i);
    expect(LEGAL).toContain('updates.vellumcode.com');
  });

  it('discloses the marketplace fetch, and at the interval the code uses', () => {
    expect(read('src/main/plugins/marketplace-fetcher.ts')).toContain('30 * 60 * 1000');
    expect(LEGAL).toMatch(/thirty minutes/i);
  });

  it('discloses the search engines the web tool really calls', () => {
    const web = read('src/main/tools/web-tools.ts');
    expect(web.toLowerCase()).toContain('duckduckgo');
    expect(web.toLowerCase()).toContain('brave');
    expect(LEGAL).toContain('DuckDuckGo');
    expect(LEGAL).toContain('Brave');
  });
});

describe('crash reporting is described as it is', () => {
  it('has no upload path, and the policy does not imply one', () => {
    const reporter = read('src/main/crash/crash-reporter.ts');
    // If an uploader is ever added, this test is the reminder to rewrite the
    // paragraph before shipping it.
    expect(reporter).not.toMatch(/\bfetch\(|submitURL|uploadToServer/);
    expect(LEGAL).toMatch(/are not uploaded/i);
  });
});

describe('what the account stores matches the schema', () => {
  const schema = read('site/deploy/schema.sql');

  it('mentions the OAuth tokens the adapter keeps', () => {
    expect(schema).toContain('refresh_token');
    expect(schema).toContain('access_token');
    expect(LEGAL).toMatch(/OAuth tokens/i);
  });

  it('mentions the account activity history', () => {
    expect(schema).toContain('CREATE TABLE IF NOT EXISTS account_events');
    expect(LEGAL).toMatch(/account activity history/i);
  });

  it('claims no analytics, and the site loads none', () => {
    const files = ['site/app/layout.tsx', 'site/app/page.tsx'];
    for (const f of files) {
      expect(read(f)).not.toMatch(/gtag|googletagmanager|plausible|posthog|@vercel\/analytics/i);
    }
    expect(LEGAL).toMatch(/no analytics or advertising trackers/i);
  });
});

describe('the terms cover what a reader needs to find', () => {
  it('reserves the name and the mark, which MIT does not cover', () => {
    expect(LEGAL).toMatch(/does not grant any right to the name/i);
  });

  it('names the governing law', () => {
    expect(LEGAL).toMatch(/governed by the law of/i);
  });

  it("keeps a consumer's mandatory rights", () => {
    expect(LEGAL).toMatch(/mandatory law of the country they live in/i);
  });
});

/**
 * The Turkish documents are the same documents.
 *
 * KVKK Article 10 wants the disclosure made in a language the reader reads,
 * and the operator is established in Türkiye — so the translation is not a
 * courtesy, it is the compliance. What makes a translated policy dangerous is
 * drift: the English one grows a paragraph about a new outbound request and
 * the Turkish one does not, and the reader who needs it most is the one who
 * cannot tell. Section counts are the cheapest thing that catches it.
 */
describe('the Turkish documents keep up with the English ones', () => {
  const TR = read('site/content/legal-tr.ts');

  const headings = (src: string, constName: string): string[] => {
    const start = src.indexOf(`export const ${constName}`);
    expect(start, `${constName} is missing`).toBeGreaterThan(-1);
    const end = src.indexOf('\nexport const ', start + 10);
    const block = src.slice(start, end === -1 ? undefined : end);
    return [...block.matchAll(/heading:\s*'([^']+)'/g)].map((m) => m[1]!);
  };

  it('translates the privacy policy section for section', () => {
    expect(headings(TR, 'PRIVACY_TR')).toHaveLength(headings(LEGAL, 'PRIVACY').length);
  });

  it('translates the terms section for section', () => {
    expect(headings(TR, 'TERMS_TR')).toHaveLength(headings(LEGAL, 'TERMS').length);
  });

  it('carries the same updated date, because they are one document', () => {
    const dateOf = (src: string, constName: string): string => {
      const at = src.indexOf(`export const ${constName}`);
      return /updated:\s*'([\d-]+)'/.exec(src.slice(at))?.[1] ?? '';
    };
    expect(dateOf(TR, 'PRIVACY_TR')).toBe(dateOf(LEGAL, 'PRIVACY'));
    expect(dateOf(TR, 'TERMS_TR')).toBe(dateOf(LEGAL, 'TERMS'));
  });

  it('states the KVKK legal ground and the Article 11 rights', () => {
    // The two things Turkish law asks for that the English text has no reason
    // to carry: why the processing is lawful, and what the person can demand.
    expect(TR).toMatch(/KVKK md\. 5/);
    expect(TR).toMatch(/KVKK md\. 11/);
    expect(TR).toMatch(/aydınlatma yükümlülüğü/);
  });

  it('is reachable — both routes exist and each points at the other', () => {
    for (const [en, tr] of [
      ['site/app/privacy/page.tsx', 'site/app/tr/privacy/page.tsx'],
      ['site/app/terms/page.tsx', 'site/app/tr/terms/page.tsx'],
    ]) {
      const enSrc = read(en!);
      const trSrc = read(tr!);
      expect(enSrc).toContain('otherHref="/tr/');
      expect(trSrc).toContain('otherHref="/');
      expect(enSrc).toContain('languages:');
      expect(trSrc).toContain('languages:');
    }
  });
});
