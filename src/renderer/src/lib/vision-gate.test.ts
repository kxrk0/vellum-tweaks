// @vitest-environment node
// This file asserts on pure functions and never touches the DOM, so it
// skips the jsdom environment. See `jsdom-gaps.test.ts` for what that
// environment provides when a file does need it.
import { describe, it, expect } from 'vitest';
import { isVisionCapable } from './vision-gate';

describe('isVisionCapable', () => {
  it('believes the provider over the model id', () => {
    // The case that blocked the user: DeepSeek Flash states
    // supportsVision: true in its own catalogue, and no id pattern knew it.
    expect(isVisionCapable('deepseek-flash', { supportsVision: true })).toBe(true);
    expect(isVisionCapable('some/unknown-seer', { supportsVision: true })).toBe(true);
  });

  it('believes a NO from the provider too', () => {
    // A name that looks vision-capable does not overrule the catalogue.
    expect(isVisionCapable('claude-text-only', { supportsVision: false })).toBe(false);
    expect(isVisionCapable('deepseek-v4-pro', { supportsVision: false })).toBe(false);
  });

  it('treats metadata with no vision field as no statement', () => {
    expect(isVisionCapable('claude-opus-5', {})).toBe(true);
    expect(isVisionCapable('qwen3-coder', {})).toBe(false);
  });

  // The patterns below are the fallback for the one case with no metadata:
  // the model list for a provider has not been fetched yet.
  it('accepts the established vision families', () => {
    expect(isVisionCapable('claude-opus-4-8')).toBe(true);
    expect(isVisionCapable('claude-sonnet-4-6')).toBe(true);
    expect(isVisionCapable('gpt-4o')).toBe(true);
    expect(isVisionCapable('gpt-4o-mini')).toBe(true);
    expect(isVisionCapable('gpt-4-vision-preview')).toBe(true);
    expect(isVisionCapable('gemini-1.5-pro')).toBe(true);
    expect(isVisionCapable('gemini-2.0-flash')).toBe(true);
    expect(isVisionCapable('deepseek-flash')).toBe(true);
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
