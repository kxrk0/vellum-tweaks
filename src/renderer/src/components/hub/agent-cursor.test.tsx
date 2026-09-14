import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { AgentCursor } from './AgentCursor';
import { useAgentCursor, CURSOR_LINGER_MS } from '@/stores/agent-cursor';

/**
 * The pointer reports where the agent touched the page. Two things have to
 * hold or it lies: the point must be mapped from the GUEST's viewport into
 * this panel's box, and it must leave when the work stops.
 */

function mountWithBox(w: number, h: number): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  // jsdom reports 0 for every layout box; the component measures its layer,
  // so the layer's size is what has to be faked.
  Object.defineProperty(HTMLDivElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return this.className === 'vlm-agent-cursor-layer' ? w : 0;
    }
  });
  Object.defineProperty(HTMLDivElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      return this.className === 'vlm-agent-cursor-layer' ? h : 0;
    }
  });
  return host;
}

beforeEach(() => {
  cleanup();
  useAgentCursor.setState({ point: null });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AgentCursor', () => {
  it('shows nothing until the agent touches the page', () => {
    const { container } = render(<AgentCursor />, { container: mountWithBox(400, 300) });
    expect(container.querySelector('.vlm-agent-cursor')).toBeNull();
    // The layer itself is always mounted — it is what measures the panel.
    expect(container.querySelector('.vlm-agent-cursor-layer')).toBeTruthy();
  });

  it('maps the guest viewport onto the panel, so a zoomed page still lands right', () => {
    const { container } = render(<AgentCursor />, { container: mountWithBox(400, 300) });
    act(() => {
      // Guest is twice the panel's size: a click at its centre is the panel's
      // centre, not a point off the right edge.
      useAgentCursor.getState().show({ x: 400, y: 300, vw: 800, vh: 600, phase: 'click' });
    });
    const el = container.querySelector('.vlm-agent-cursor') as HTMLElement;
    expect(el.style.transform).toBe('translate3d(200px, 150px, 0)');
  });

  it('rings on a click and not on a move — the landing is the click', () => {
    const { container } = render(<AgentCursor />, { container: mountWithBox(400, 300) });
    act(() => {
      useAgentCursor.getState().show({ x: 10, y: 10, vw: 400, vh: 300, phase: 'move' });
    });
    expect(container.querySelector('.vlm-agent-cursor-ring')).toBeNull();
    act(() => {
      useAgentCursor.getState().show({ x: 10, y: 10, vw: 400, vh: 300, phase: 'click' });
    });
    expect(container.querySelector('.vlm-agent-cursor-ring')).toBeTruthy();
  });

  it('leaves when the work stops — a pointer left behind claims the agent is still there', () => {
    vi.useFakeTimers();
    const { container } = render(<AgentCursor />, { container: mountWithBox(400, 300) });
    act(() => {
      useAgentCursor.getState().show({ x: 10, y: 10, vw: 400, vh: 300, phase: 'click' });
    });
    expect(container.querySelector('.vlm-agent-cursor')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(CURSOR_LINGER_MS + 10);
    });
    expect(container.querySelector('.vlm-agent-cursor')).toBeNull();
  });

  it('clamps a point outside the page into the panel rather than off it', () => {
    const { container } = render(<AgentCursor />, { container: mountWithBox(400, 300) });
    act(() => {
      useAgentCursor.getState().show({ x: 9999, y: -50, vw: 400, vh: 300, phase: 'click' });
    });
    const el = container.querySelector('.vlm-agent-cursor') as HTMLElement;
    expect(el.style.transform).toBe('translate3d(400px, 0px, 0)');
  });
});
