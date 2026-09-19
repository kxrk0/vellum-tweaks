import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { useEffect, useRef, useState, type ReactElement } from 'react';
import { DialogFocusGuard } from './DialogFocusGuard';

/**
 * One guard for every dialog, instead of nineteen wirings.
 *
 * This renderer has nineteen panels carrying `role="dialog"`, most with
 * `aria-modal="true"`, and not one of them trapped focus. `aria-modal` is a
 * promise to assistive technology that the rest of the page is inert; without
 * a trap the promise is false and Tab walks out of the dialog into the content
 * it is covering.
 *
 * `useDialogFocus` existed, documented, imported by nothing. Wiring it into
 * nineteen components is nineteen chances to forget the twentieth. This
 * watches the document instead: whatever opens last is the dialog, focus goes
 * in, Tab cycles inside it, and closing hands focus back.
 */

function Harness({ open, empty = false, extra = false }: { open: boolean; empty?: boolean; extra?: boolean }): ReactElement {
  return (
    <div>
      <DialogFocusGuard />
      <button data-testid="outside">outside</button>
      {open && (
        <div role="dialog" aria-modal="true" data-testid="panel">
          {!empty && <input data-testid="first" />}
          {!empty && <button data-testid="last">ok</button>}
          {extra && <span data-testid="extra">more</span>}
        </div>
      )}
    </div>
  );
}

function Stacked(): ReactElement {
  const [second, setSecond] = useState(false);
  return (
    <div>
      <DialogFocusGuard />
      <div role="dialog" data-testid="first-dialog">
        <button data-testid="a" onClick={() => setSecond(true)}>
          open
        </button>
      </div>
      {second && (
        <div role="dialog" data-testid="second-dialog">
          <button data-testid="b">b</button>
        </div>
      )}
    </div>
  );
}

// jsdom has no layout, so `offsetParent` is null for everything and the
// visibility filter would drop every control. Real browsers answer it.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.parentElement;
    },
  });
});

afterEach(cleanup);

const settle = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('DialogFocusGuard', () => {
  it('lands focus on the first control when a dialog appears', async () => {
    const { getByTestId } = render(<Harness open={false} />);
    getByTestId('outside').focus();
    cleanup();
    const view = render(<Harness open />);
    await settle();
    expect(document.activeElement).toBe(view.getByTestId('first'));
  });

  it('cycles Tab from the last control back to the first', async () => {
    const { getByTestId } = render(<Harness open />);
    await settle();
    getByTestId('last').focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(getByTestId('first'));
  });

  it('cycles Shift+Tab from the first control to the last', async () => {
    const { getByTestId } = render(<Harness open />);
    await settle();
    getByTestId('first').focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(getByTestId('last'));
  });

  it('pulls focus back in when something outside has it', async () => {
    const { getByTestId } = render(<Harness open />);
    await settle();
    getByTestId('outside').focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(getByTestId('panel').contains(document.activeElement)).toBe(true);
  });

  it('traps inside the dialog that opened last', async () => {
    const { getByTestId } = render(<Stacked />);
    await settle();
    fireEvent.click(getByTestId('a'));
    await settle();
    getByTestId('a').focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(getByTestId('b'));
  });

  it('pulls focus back with Shift+Tab too, not only Tab', async () => {
    const { getByTestId } = render(<Harness open />);
    await settle();
    getByTestId('outside').focus();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(getByTestId('last'));
  });

  it('does not yank focus when the dialog changes under it', async () => {
    // A dialog that re-renders — a list filtering, a spinner resolving —
    // fires the observer again. The user is mid-form; leave them there.
    const { getByTestId, rerender } = render(<Harness open />);
    await settle();
    const last = getByTestId('last');
    last.focus();
    rerender(<Harness open extra />);
    await settle();
    expect(document.activeElement).toBe(last);
  });

  it('leaves a dialog that focused its own control alone', async () => {
    // The case this guard exists to get right. An overlay that focuses its
    // search field on mount must keep that focus — the guard is here to trap
    // Tab, not to overrule a panel that knows where the user should start.
    function SelfFocusing(): ReactElement {
      const ref = useRef<HTMLInputElement>(null);
      useEffect(() => ref.current?.focus(), []);
      return (
        <div>
          <DialogFocusGuard />
          <div role="dialog" data-testid="panel">
            <button data-testid="first">first</button>
            <input data-testid="search" ref={ref} />
          </div>
        </div>
      );
    }
    const { getByTestId } = render(<SelfFocusing />);
    await settle();
    expect(document.activeElement).toBe(getByTestId('search'));
  });

  it('leaves the page alone when no dialog is open', async () => {
    const { getByTestId } = render(<Harness open={false} />);
    await settle();
    const outside = getByTestId('outside');
    outside.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(outside);
  });

  it('holds focus on a dialog with nothing focusable rather than letting it escape', async () => {
    const { getByTestId } = render(<Harness open empty />);
    await settle();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(getByTestId('panel').contains(document.activeElement)).toBe(true);
  });

  it('gives focus back to what had it when the dialog closes', async () => {
    const { getByTestId, rerender } = render(<Harness open={false} />);
    const outside = getByTestId('outside');
    outside.focus();
    rerender(<Harness open />);
    await settle();
    expect(getByTestId('panel').contains(document.activeElement)).toBe(true);
    rerender(<Harness open={false} />);
    await settle();
    expect(document.activeElement).toBe(outside);
  });
});
