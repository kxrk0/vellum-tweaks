import { describe, it, expect } from 'vitest';
import { isVisionCapable } from './vision-gate';

describe('isVisionCapable', () => {
  it('accepts the established vision families', () => {
    expect(isVisionCapable('claude-opus-4-8')).toBe(true);
    expect(isVisionCapable('claude-sonnet-4-6')).toBe(true);
    expect(isVisionCapable('gpt-4o')).toBe(true);
    expect(isVisionCapable('gpt-4o-mini')).toBe(true);
    expect(isVisionCapable('gpt-4-vision-preview')).toBe(true);
    expect(isVisionCapable('gemini-1.5-pro')).toBe(true);
    expect(isVisionCapable('gemini-2.0-flash')).toBe(true);
  });

  it('accepts MiniMax M3 in its OpenRouter slug forms (the reported bug)', () => {
    expect(isVisionCapable('minimax/minimax-m3')).toBe(true);
    expect(isVisionCapable('minimax/minimax-m3:free')).toBe(true);
    expect(isVisionCapable('minimax-m3')).toBe(true);
  });

  it('still gates text-only models, including the earlier MiniMax line', () => {
    expect(isVisionCapable('minimax/minimax-m2.5')).toBe(false);
    expect(isVisionCapable('minimax/abab6.5')).toBe(false);
    expect(isVisionCapable('qwen/qwen3-coder')).toBe(false);
    expect(isVisionCapable('gpt-oss-120b')).toBe(false);
    expect(isVisionCapable('deepseek-chat')).toBe(false);
    expect(isVisionCapable('')).toBe(false);
  });
});
