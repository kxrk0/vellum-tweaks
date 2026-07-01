import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { PlanCard } from './PlanCard';
import type { ToolCallView } from '@/stores/chat';

function tool(finalInput?: Record<string, unknown>): ToolCallView {
  return { id: 'p', name: 'update_plan', partialJson: '', status: 'success', finalInput };
}

const FI = {
  title: 'Test plan',
  summary: 'Verify before ship.',
  steps: [
    { title: 'Read', status: 'completed' },
    { title: 'Wire', status: 'in_progress' },
    { title: 'Test', status: 'pending' },
  ],
};

afterEach(() => {
  cleanup();
});

describe('PlanCard (compact inline tick)', () => {
  it('renders one quiet line: eyebrow + title + done/total count', () => {
    const { container, getByText } = render(<PlanCard tool={tool(FI)} />);
    expect(getByText('Test plan')).toBeInTheDocument();
    expect(container.querySelector('.vlm-planline-count')?.textContent).toBe('1/3');
    // It's a line, not the old expandable card — no card head / steps list.
    expect(container.querySelector('.vlm-plancard')).toBeNull();
    expect(container.querySelector('.vlm-plan-steps')).toBeNull();
  });

  it('shows the live pulse dot while a step is in_progress', () => {
    const { container } = render(<PlanCard tool={tool(FI)} />);
    expect(container.querySelector('.vlm-planline-live')).not.toBeNull();
  });

  it('hides the live dot when no step is in_progress', () => {
    const noActive = { ...FI, steps: [{ title: 'a', status: 'completed' }, { title: 'b', status: 'pending' }] };
    const { container } = render(<PlanCard tool={tool(noActive)} />);
    expect(container.querySelector('.vlm-planline-live')).toBeNull();
  });

  it('shows a streaming title before finalInput lands', () => {
    const { getByText, container } = render(<PlanCard tool={tool(undefined)} />);
    expect(getByText('Writing plan…')).toBeInTheDocument();
    // No count until steps exist.
    expect(container.querySelector('.vlm-planline-count')).toBeNull();
  });
});
