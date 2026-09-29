import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { TaskUsageLine } from './TaskUsageLine';
import { useSpend } from '@/stores/spend';

/** Tokens always; dollars only for a model the user priced — never $0.00 for unknown. */

const usage = { requests: 7, inputTokens: 18_000, outputTokens: 240, model: 'deepseek-flash' };

beforeEach(cleanup);

describe('TaskUsageLine', () => {
  it('prices a model the user priced', () => {
    useSpend.setState({
      status: { limits: { dailyTokens: null, monthlyTokens: null, warnThreshold: 0.8, priceTable: { 'deepseek-flash': { input: 1, output: 2 } } } },
    } as never);
    render(<TaskUsageLine usage={usage} />);
    expect(screen.getByText('18.2K tokens · 7 requests · $0.02')).toBeTruthy();
  });

  it('says a model has no price instead of calling it free', () => {
    useSpend.setState({ status: { limits: { dailyTokens: null, monthlyTokens: null, warnThreshold: 0.8 } } } as never);
    render(<TaskUsageLine usage={usage} />);
    const line = screen.getByText('18.2K tokens · 7 requests');
    expect(line.getAttribute('title')).toMatch(/no price for deepseek-flash/);
    expect(screen.queryByText(/\$/)).toBeNull();
  });
});
