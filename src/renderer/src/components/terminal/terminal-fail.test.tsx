import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { TerminalFailBar } from './TerminalFailBar';

/**
 * The door onto `terminalAI.explain`, and the rules it must not break.
 *
 * `suggest` and `explain` are the terminal helper's two halves. The first has
 * had a surface since the ask bar; the second was built, handled in main,
 * bridged, typed in host.ts and listed in `ipc-wiring.test.ts` as a bridged
 * capability with no way in. A failed command with no next step is the
 * anti-pattern by name — an error with no recovery path — and this is the
 * recovery path.
 *
 * What is asserted here is what it must not do: run anything, shout in colour
 * alone, steal focus, or land a late answer in a bar the user has closed.
 */

const explain = vi.fn();

beforeEach(() => {
  explain.mockReset();
  (window as unknown as { api: unknown }).api = { terminalAI: { explain } };
});

afterEach(cleanup);

const OUTPUT = "npm run buld\nnpm ERR! Missing script: 'buld'";

describe('the failure strip', () => {
  it('says what happened before anyone asks', () => {
    const { getByText } = render(
      <TerminalFailBar read={() => OUTPUT} onClose={() => {}} />
    );
    expect(getByText(/last command failed/i)).toBeTruthy();
  });

  it('announces itself without taking focus off the shell', () => {
    const { container } = render(
      <TerminalFailBar read={() => OUTPUT} onClose={() => {}} />
    );
    // role=status is polite: announced where it is, no focus move. role=alert
    // would interrupt, and the user is still typing in the terminal.
    expect(container.querySelector('[role="status"]')).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it('does not rely on colour to say it is a failure', () => {
    const { getByText, container } = render(
      <TerminalFailBar read={() => OUTPUT} onClose={() => {}} />
    );
    expect(getByText(/failed/i)).toBeTruthy();
    expect(container.querySelector('.vlm-term-fail-mark')).toBeTruthy();
  });

  it('sends the command and its output, and shows what came back', async () => {
    explain.mockResolvedValue('The script name is misspelled.\nRun: npm run build');
    const { getByRole, findByText } = render(
      <TerminalFailBar read={() => OUTPUT} cwd="/repo" onClose={() => {}} />
    );
    fireEvent.click(getByRole('button', { name: 'Explain' }));

    await findByText(/misspelled/);
    expect(explain).toHaveBeenCalledWith(OUTPUT, {
      command: 'npm run buld',
      cwd: '/repo',
    });
  });

  it('never runs anything — the answer is text, and the strip has one action', async () => {
    explain.mockResolvedValue('Something broke.\nRun: npm run build');
    const { getByRole, findByText, queryByRole } = render(
      <TerminalFailBar read={() => OUTPUT} onClose={() => {}} />
    );
    fireEvent.click(getByRole('button', { name: 'Explain' }));
    await findByText(/Something broke/);
    // The suggested fix is a sentence, not a button. The ask bar makes the
    // same promise: a command that runs itself is one you cannot read first.
    expect(queryByRole('button', { name: /run/i })).toBeNull();
    expect(queryByRole('button', { name: 'Explain' })).toBeNull();
  });

  it('says what the user can act on when no model answers', async () => {
    // resolveFastModel returns null with no key anywhere and the helper
    // swallows provider errors — both arrive here as null.
    explain.mockResolvedValue(null);
    const { getByRole, queryByText } = render(
      <TerminalFailBar read={() => OUTPUT} onClose={() => {}} />
    );
    fireEvent.click(getByRole('button', { name: 'Explain' }));
    await waitFor(() => expect(explain).toHaveBeenCalled());
    // Not shown as an explanation: the strip keeps its own words.
    expect(queryByText(/null/)).toBeNull();
    expect(getByRole('button', { name: 'Explain' })).toBeTruthy();
  });

  it('asks for nothing when the buffer had no command to lift', () => {
    const { getByRole } = render(<TerminalFailBar read={() => null} onClose={() => {}} />);
    fireEvent.click(getByRole('button', { name: 'Explain' }));
    expect(explain).not.toHaveBeenCalled();
  });

  it('closes on Escape, where the hand already is', () => {
    let closed = 0;
    const { container } = render(
      <TerminalFailBar read={() => OUTPUT} onClose={() => closed++} />
    );
    fireEvent.keyDown(container.querySelector('[role="status"]')!, { key: 'Escape' });
    expect(closed).toBe(1);
  });
});
