import { describe, it, expect } from 'vitest';
import { isVisionCapable, visionRefusal, countImageBlocks } from './vision';

/**
 * The guard that was on one of two doors.
 *
 * `ollama/gpt-oss:120b` states nothing about vision and matches no pattern, so
 * it cannot see — and on 2026-09-19 it was handed a 44 KB screenshot anyway
 * (dev DB, chat ab383317, message at 04:48:31Z; the audit log names the model
 * in the same second). The message reached history, the provider swapped the
 * picture for a note, and the user learned about it from the model.
 */

const IMG = { type: 'image' } as const;
const TXT = { type: 'text' } as const;

describe('isVisionCapable', () => {
  it('believes the provider over the model id', () => {
    expect(isVisionCapable('deepseek-flash', { supportsVision: false })).toBe(false);
    expect(isVisionCapable('some-unknown-vlm', { supportsVision: true })).toBe(true);
  });

  it('falls back to the patterns only when nothing is stated', () => {
    expect(isVisionCapable('gpt-oss:120b', undefined)).toBe(false);
    expect(isVisionCapable('gpt-oss:120b', {})).toBe(false);
    expect(isVisionCapable('claude-opus-5', undefined)).toBe(true);
  });
});

describe('visionRefusal', () => {
  it('lets a text-only message through to any model', () => {
    expect(visionRefusal([TXT], 'gpt-oss:120b', {})).toBeNull();
  });

  it('refuses the exact message that got through on 2026-09-19', () => {
    const msg = visionRefusal([IMG], 'gpt-oss:120b', {});
    expect(msg).toContain('gpt-oss:120b');
    expect(msg).toMatch(/doesn't accept image input/);
  });

  it('names the model the way the user sees it', () => {
    expect(visionRefusal([IMG], 'gpt-oss:120b', { displayName: 'GPT-OSS 120B' })).toContain(
      'GPT-OSS 120B'
    );
  });

  it('counts, so two dropped pictures do not read as one', () => {
    expect(visionRefusal([TXT, IMG, IMG], 'gpt-oss:120b', {})).toContain('2 images');
  });

  it('says nothing when the model can see', () => {
    expect(visionRefusal([IMG], 'deepseek-flash', { supportsVision: true })).toBeNull();
  });
});

describe('countImageBlocks', () => {
  it('reads the shape both processes use', () => {
    expect(countImageBlocks([TXT, IMG, { type: 'tool_result' }, IMG])).toBe(2);
  });
});
