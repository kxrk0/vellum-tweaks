import { describe, it, expect } from 'vitest';
import { preflightDisplay } from './preflight-display';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stripComments } from '@shared/strip-comments';

/**
 * The tool card has drawn diagnostics since before anything sent it any.
 *
 * `ToolDisplay` declares a `diagnostics` kind, `ToolCallCard` extracts it into
 * a `DiagnosticsDisplay` type and renders a whole `DiagnosticsList` — severity
 * badge, rule code, a clickable `file:line` — and `agent.ts` persists a
 * ToolDisplay to `ui_meta` so it replays. Nothing in main has ever
 * constructed one. The LSP pre-flight already computes exactly these findings
 * for every write: it returns them as TEXT for the model and broadcasts a
 * count to the composer's status chip, and the card half sat unused.
 *
 * `col` is the one field the pre-flight does not have. `PreviewDiagnostic` is
 * `{ line, text, code? }` — a column would have to be invented, so the field
 * is optional now and the row prints `file:line` without it. That is this
 * codebase's own rule twice over: the terminal fail-bar prints no exit NUMBER
 * because one of the two shells lies about it, and `cacheReadTokens` is
 * `undefined` rather than 0 because "no hit" and "no answer" are different
 * facts.
 *
 * `severity` is NOT a guess: `previewDiagnostics` keeps LSP severity 1 only,
 * on the stated grounds that a warning is a linter's opinion and an edit is
 * not wrong for provoking one.
 */

describe('preflightDisplay', () => {
  it('turns pre-flight findings into rows the card can draw', () => {
    const d = preflightDisplay('src/a.ts', 'TypeScript', [
      { line: 12, text: "Cannot find name 'foo'.", code: 2304 },
      { line: 40, text: 'Type error.' },
    ]);

    expect(d).not.toBeNull();
    expect(d!.kind).toBe('diagnostics');
    expect(d!.source).toBe('TypeScript');
    expect(d!.rows).toEqual([
      {
        file: 'src/a.ts',
        line: 12,
        severity: 'error',
        message: "Cannot find name 'foo'.",
        code: '2304',
      },
      { file: 'src/a.ts', line: 40, severity: 'error', message: 'Type error.' },
    ]);
  });

  it('never invents a column', () => {
    const d = preflightDisplay('a.ts', 'TypeScript', [{ line: 1, text: 'x' }]);
    expect(Object.keys(d!.rows[0]!)).not.toContain('col');
  });

  it('caps the list and says it capped it', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ line: i + 1, text: 'e' }));
    const d = preflightDisplay('a.ts', 'TypeScript', many)!;

    expect(d.rows.length).toBeLessThan(many.length);
    expect(d.truncated).toBe(true);
  });

  it('says nothing when the edit introduced nothing', () => {
    // `previewDiagnostics` answers `[]` for "looked, found none" and `null`
    // for "nobody looked"; neither is a finding to draw.
    expect(preflightDisplay('a.ts', 'TypeScript', [])).toBeNull();
    expect(preflightDisplay('a.ts', 'TypeScript', null)).toBeNull();
  });

  it('carries a numeric rule code across as text, the way the row wants it', () => {
    const d = preflightDisplay('a.ts', 'TypeScript', [{ line: 3, text: 'e', code: 7006 }])!;
    expect(d.rows[0]!.code).toBe('7006');
  });
});

/**
 * And the write tools have to ATTACH it.
 *
 * The fold is pure; its tests say nothing about the four returns that carry a
 * result back. Comments are stripped first, for the reason the other source
 * gates do it.
 */
describe('the write tools carry it back', () => {
  const src = stripComments(
    fs.readFileSync(path.join(__dirname, 'file-ops.ts'), 'utf-8')
  );

  it('builds one from the pre-flight', () => {
    expect(src).toMatch(/preflightDisplay\(relPath/);
  });

  it('returns it from every write that ran the pre-flight', () => {
    // Two in write_to_file (the model's content, and the user-edited apply),
    // two in replace_in_file. A write that computed the findings and dropped
    // them is the state this whole file is about.
    const attached = [...src.matchAll(/display: preflight\.display/g)].length;
    expect(attached, 'a write path computes the findings and drops them').toBe(4);
  });
});
