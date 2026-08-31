import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { StatusLine } from './AssistantBody';
import { useChat, type AssistantTurn, type ToolCallView } from '@/stores/chat';

/**
 * The status line has to be true.
 *
 * It used to cycle six invented words — "Spelunking, Weaving, Pondering" — on
 * a five-second timer, so a run reading files and a run that had silently
 * stalled produced identical output, and a screen reader was handed a new
 * fictional word every five seconds through its `aria-live` region. These
 * pin it to actual state, and pin the cases where it must say NOTHING: two
 * things moving at once is one too many.
 */

const turn = (over: Partial<AssistantTurn> = {}): AssistantTurn =>
  ({
    id: 't1',
    thinking: '',
    text: '',
    toolCallIds: [],
    body: [],
    streaming: true,
    ...over,
  }) as AssistantTurn;

const call = (over: Partial<ToolCallView> = {}): ToolCallView =>
  ({
    id: 'c1',
    name: 'read_file',
    partialJson: '',
    status: 'running',
    ...over,
  }) as ToolCallView;

beforeEach(() => {
  cleanup();
  useChat.setState({ toolCalls: {} });
});

describe('StatusLine', () => {
  it('says nothing while a tool runs — its activity row is already saying it', () => {
    // The running step is announced in place, under the counted header it
    // belongs to. Repeating it down here put the same sentence on screen
    // twice, in two places, moving at two different times.
    useChat.setState({
      toolCalls: { c1: call({ finalInput: { path: 'src/main/agent/agent.ts' } }) },
    });
    const { container } = render(<StatusLine turn={turn({ toolCallIds: ['c1'] })} />);
    expect(container.firstChild).toBeNull();
  });

  it('is silent for a queued call too, not just a running one', () => {
    useChat.setState({ toolCalls: { c1: call({ status: 'pending' }) } });
    const { container } = render(<StatusLine turn={turn({ toolCallIds: ['c1'] })} />);
    expect(container.firstChild).toBeNull();
  });

  it('ignores a tool that has already finished', () => {
    useChat.setState({
      toolCalls: { c1: call({ status: 'done', finalInput: { path: 'a.ts' } }) },
    });
    render(<StatusLine turn={turn({ toolCallIds: ['c1'], body: [{ kind: 'tools', ids: ['c1'] }] })} />);
    const text = screen.getByRole('status').textContent ?? '';
    expect(text).not.toMatch(/a\.ts/);
  });

  it('says the turn is starting when nothing has happened yet', () => {
    render(<StatusLine turn={turn()} />);
    expect(screen.getByRole('status').textContent?.trim().length).toBeGreaterThan(1);
  });

  it('reports the gap after activity, which is the wait Cursor narrates', () => {
    render(<StatusLine turn={turn({ body: [{ kind: 'tools', ids: ['c1'] }] })} />);
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('falls silent while the answer is streaming — the text is its own proof of life', () => {
    const { container } = render(
      <StatusLine turn={turn({ body: [{ kind: 'text', text: 'Here is the answer' }] })} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('falls silent while a thinking block is open — that header already shimmers', () => {
    const { container } = render(
      <StatusLine turn={turn({ body: [{ kind: 'thinking', text: 'hm', startedAt: 1 }] })} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('speaks again once thinking has closed', () => {
    render(
      <StatusLine turn={turn({ body: [{ kind: 'thinking', text: 'hm', startedAt: 1, endedAt: 2 }] })} />
    );
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('is one atomic live region, so rows cannot announce over each other', () => {
    render(<StatusLine turn={turn()} />);
    const el = screen.getByRole('status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.getAttribute('aria-atomic')).toBe('true');
  });

  it('an empty text block is not an answer — the wait is still on', () => {
    render(<StatusLine turn={turn({ body: [{ kind: 'text', text: '   ' }] })} />);
    expect(screen.getByRole('status')).toBeTruthy();
  });
});

describe('the phase says what actually happened', () => {
  // The line this replaced cycled six invented words on a timer. The fix for
  // that is not a longer list of invented words — it is saying the one true
  // thing available at that moment, and the generic phrase where nothing
  // distinguishes it.
  const withTools = (calls: Record<string, Partial<ToolCallView>>) => {
    useChat.setState({
      toolCalls: Object.fromEntries(
        Object.entries(calls).map(([id, c]) => [id, call({ id, status: 'done', ...c })])
      ) as never,
    });
  };
  const afterTools = (ids: string[]) =>
    turn({ toolCallIds: ids, body: [{ kind: 'tools', ids }] });

  it('names the tool that failed — the pause has a cause worth stating', () => {
    withTools({ c1: { name: 'search_files', isError: true } });
    render(<StatusLine turn={afterTools(['c1'])} />);
    expect(screen.getByRole('status').textContent).toMatch(/search_files/);
  });

  it('names the file it just wrote', () => {
    withTools({ c1: { name: 'write_to_file', finalInput: { path: 'src/main/agent/agent.ts' } } });
    render(<StatusLine turn={afterTools(['c1'])} />);
    // The tail only — the line has one row of space.
    expect(screen.getByRole('status').textContent).toMatch(/agent\.ts/);
    expect(screen.getByRole('status').textContent).not.toMatch(/src\/main/);
  });

  it('a failure outranks a write, because the failure is the reason for the pause', () => {
    withTools({ c1: { name: 'write_to_file', isError: true, finalInput: { path: 'a.ts' } } });
    render(<StatusLine turn={afterTools(['c1'])} />);
    expect(screen.getByRole('status').textContent).toMatch(/write_to_file/);
  });

  it('says how far in once a run is long — a wait that looks the same at step 3 and 30 reads as frozen', () => {
    const ids = Array.from({ length: 9 }, (_, i) => `c${i}`);
    withTools(Object.fromEntries(ids.map((id) => [id, { name: 'read_file' }])));
    render(<StatusLine turn={afterTools(ids)} />);
    expect(screen.getByRole('status').textContent).toMatch(/9/);
  });

  it('a short read-only run gets the plain phrase — nothing distinguishes it', () => {
    withTools({ c1: { name: 'read_file', finalInput: { path: 'a.ts' } } });
    const text = (() => {
      render(<StatusLine turn={afterTools(['c1'])} />);
      return screen.getByRole('status').textContent ?? '';
    })();
    expect(text).not.toMatch(/read_file/);
    expect(text.trim().length).toBeGreaterThan(1);
  });

  it('describes the LAST completed call, not the first', () => {
    withTools({
      c1: { name: 'read_file', finalInput: { path: 'a.ts' } },
      c2: { name: 'search_files', isError: true },
    });
    render(<StatusLine turn={afterTools(['c1', 'c2'])} />);
    expect(screen.getByRole('status').textContent).toMatch(/search_files/);
  });
});
