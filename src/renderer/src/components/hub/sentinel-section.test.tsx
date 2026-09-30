import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { SentinelSection } from './SentinelSection';
import { SentinelOverlay } from '../overlays/SentinelOverlay';
import { ConfirmHost } from '@/components/ConfirmDialog';
import { useChat } from '@/stores/chat';
import { useBackground } from '@/stores/background';
import { useGitConnection } from '@/stores/git-connection';
import type { BackgroundTaskSummary, GitConnection, SentinelConfig, SentinelProposal, SentinelView } from '@shared/types';

/**
 * The sentinel's two surfaces hold what they promise the user: a proposal
 * says what and why, and a yes or a no reaches main with the reason; a task
 * it started reads as work in progress, not as git; and the settings send
 * exactly the three answers and the never-touch paths the user wrote.
 */

const T0 = Date.now();
const CONFIG: SentinelConfig = { goal: 'Make the CSV export reliable', enabled: true, everyMinutes: 180, start: 'ask', finish: 'ask', neverTouch: [], looksAt: ['issues', 'checks', 'markers'] };

const proposal = (over: Partial<SentinelProposal>): SentinelProposal => ({
  id: 'p1',
  title: 'Handle quotes in CSV cells',
  brief: 'Escape them.',
  reason: 'A quote in a cell breaks the row.',
  source: 'goal',
  ref: null,
  done: [],
  createdAt: T0,
  state: 'open',
  ...over,
});

let current: SentinelView;
const calls: unknown[][] = [];
let runnersList: Array<{ name: string }> = [];

function stub(): void {
  (window as unknown as { api: unknown }).api = {
    sentinel: {
      get: async () => current,
      save: async (c: unknown) => {
        calls.push(['save', c]);
        return { ok: true, view: current };
      },
      patrolNow: async () => {
        calls.push(['patrol']);
        return current;
      },
      start: async (id: string) => {
        calls.push(['start', id]);
        return current;
      },
      dismiss: async (id: string, reason: string) => {
        calls.push(['dismiss', id, reason]);
        return current;
      },
      unmute: async (s: string) => {
        calls.push(['unmute', s]);
        return current;
      },
      onChanged: () => () => {},
      rest: async (on: boolean) => {
        calls.push(['rest', on]);
        return current;
      },
      send: async (id: string, runner: string, edit?: unknown) => {
        calls.push(['send', id, runner, edit]);
        return current;
      },
    },
    remote: { list: async () => runnersList },
  };
}

beforeEach(() => {
  cleanup();
  calls.length = 0;
  runnersList = [];
  current = {
    root: 'C:/repo',
    config: CONFIG,
    proposals: [proposal({})],
    lastPatrol: { at: T0 - 12 * 60_000, result: 'proposed', detail: '1 new', unavailable: ['issues'] },
    patrolling: false,
    nextPatrolAt: T0 + 60_000,
    muted: [],
    week: { proposed: 5, started: 3, landed: 2, skipped: 1, asked: 4 },
    progress: { text: 'Quotes are handled; empty rows are next.', at: T0 },
  };
  stub();
  useChat.setState({ workspaceRoot: 'C:/repo' });
  useBackground.setState({ tasks: [] } as never);
  act(() => {
    useGitConnection.setState({ connection: { isRepo: true } as GitConnection, loaded: true });
  });
});

describe('SentinelSection', () => {
  it('shows the goal, when it last looked and what it could not read, and a proposal with its reason', async () => {
    render(<SentinelSection />);
    expect(await screen.findByText('Make the CSV export reliable')).toBeTruthy();
    expect(screen.getByText(/Last looked .*could not read GitHub issues/)).toBeTruthy();
    expect(screen.getByText('Handle quotes in CSV cells')).toBeTruthy();
    expect(screen.getByText('A quote in a cell breaks the row.')).toBeTruthy();
    expect(screen.getByText('This week: 5 proposed, 3 started, 2 added to the project (4 model calls).')).toBeTruthy();
    expect(screen.getByText('Quotes are handled; empty rows are next.')).toBeTruthy();
  });

  it('offers to start a proposal on a runner when there is one', async () => {
    runnersList = [{ name: 'box' }];
    render(<SentinelSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'On box' }));
    await waitFor(() => expect(calls).toContainEqual(['send', 'p1', 'box', undefined]));
  });

  it('starts a proposal on a yes and sends the reason for a no', async () => {
    render(<SentinelSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await waitFor(() => expect(calls).toContainEqual(['start', 'p1']));
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    fireEvent.click(screen.getByRole('button', { name: 'Wrong idea' }));
    await waitFor(() => expect(calls).toContainEqual(['dismiss', 'p1', 'wrong']));
  });

  it('opens a proposal to show what it will do, and starts it with what the user changed', async () => {
    (window as unknown as { api: { sentinel: { start: unknown } } }).api.sentinel.start = async (id: string, edit?: unknown) => {
      calls.push(['start', id, edit]);
      return current;
    };
    render(<SentinelSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Handle quotes in CSV cells' }));
    expect(screen.getByText('Escape them.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Change it first' }));
    fireEvent.change(screen.getByLabelText('What it will do'), { target: { value: 'Escape them in the writer only.' } });
    fireEvent.change(screen.getByLabelText('Done when'), { target: { value: 'npm test -- csv' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start with my changes' }));
    await waitFor(() => expect(calls).toContainEqual(['start', 'p1', { brief: 'Escape them in the writer only.', done: ['npm test -- csv'] }]));
  });

  it('puts a proposal in the chat to talk over, and neither starts nor dismisses it', async () => {
    const filled: string[] = [];
    const on = (e: Event): void => {
      filled.push((e as CustomEvent<{ text: string }>).detail.text);
    };
    window.addEventListener('vlm:fill-chat-input', on);
    render(<SentinelSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Handle quotes in CSV cells' }));
    fireEvent.click(screen.getByRole('button', { name: 'Talk it over' }));
    window.removeEventListener('vlm:fill-chat-input', on);
    expect(filled).toHaveLength(1);
    expect(filled[0]).toContain('Do not make changes yet.\n\nHandle quotes in CSV cells\nEscape them.');
    expect(calls).toEqual([]);
  });

  it('reads a started proposal as work in progress, then as waiting for the user with why it was held', async () => {
    current = { ...current, proposals: [proposal({ state: 'started', taskId: 't1' })] };
    useBackground.setState({ tasks: [{ id: 't1', status: 'running' } as BackgroundTaskSummary] } as never);
    const { unmount } = render(<SentinelSection />);
    expect(await screen.findByText('Working on it')).toBeTruthy();
    unmount();
    current = { ...current, proposals: [proposal({ state: 'started', taskId: 't1', held: 'Its checks did not run: no node_modules' })] };
    useBackground.setState({ tasks: [{ id: 't1', status: 'completed' } as BackgroundTaskSummary] } as never);
    render(<SentinelSection />);
    expect(await screen.findByText('Its checks did not run: no node_modules')).toBeTruthy();
  });

  it('offers to take a landing back out, and asks first', async () => {
    const undone: string[] = [];
    (window as unknown as { api: Record<string, unknown> }).api.background = {
      undoMerge: async (id: string) => {
        undone.push(id);
      },
    };
    current = { ...current, proposals: [proposal({ state: 'started', taskId: 't9', outcome: 'landed', settledAt: T0 })] };
    useBackground.setState({ tasks: [{ id: 't9', status: 'completed', landed: 'merged', undoable: true } as BackgroundTaskSummary] } as never);
    render(
      <>
        <SentinelSection />
        <ConfirmHost />
      </>
    );
    expect(await screen.findByText('Added to your project')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText(/removed by new commits/)).toBeTruthy();
    expect(undone).toEqual([]);
    const buttons = screen.getAllByRole('button', { name: 'Undo' });
    fireEvent.click(buttons[buttons.length - 1]!);
    await waitFor(() => expect(undone).toEqual(['t9']));
  });

  it('rests for today on one click, and says until when', async () => {
    const { unmount } = render(<SentinelSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rest for today' }));
    await waitFor(() => expect(calls).toContainEqual(['rest', true]));
    unmount();
    current = { ...current, restingUntil: T0 + 3_600_000 };
    render(<SentinelSection />);
    expect(await screen.findByText(/^Resting until/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Wake it' }));
    await waitFor(() => expect(calls).toContainEqual(['rest', false]));
  });

  it('says it is waiting while the user works', async () => {
    current = { ...current, waitingOn: 'changes' };
    render(<SentinelSection />);
    expect(await screen.findByText(/your project has changes of its own/)).toBeTruthy();
  });

  it('says which sources it stopped proposing from, and brings one back', async () => {
    current = { ...current, muted: ['marker'] };
    render(<SentinelSection />);
    expect(await screen.findByText(/stopped proposing from TODO notes/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Bring back TODO notes' }));
    await waitFor(() => expect(calls).toContainEqual(['unmute', 'marker']));
  });

  it('asks for a goal before anything else, and is not there outside a repository', async () => {
    current = { ...current, config: null, proposals: [], lastPatrol: null };
    const { unmount } = render(<SentinelSection />);
    expect(await screen.findByRole('button', { name: 'Give it a goal' })).toBeTruthy();
    unmount();
    act(() => {
      useGitConnection.setState({ connection: { isRepo: false } as GitConnection, loaded: true });
    });
    const { container } = render(<SentinelSection />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe('');
  });
});

describe('SentinelOverlay', () => {
  it('sends the goal, the three answers and the never-touch paths the user wrote', async () => {
    render(<SentinelOverlay />);
    act(() => {
      window.dispatchEvent(new CustomEvent('vlm:open-sentinel'));
    });
    const goal = await screen.findByLabelText('What should this project become?');
    fireEvent.change(goal, { target: { value: 'Ship v2' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Every hour' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Start on its own' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Add it to my project (merge)' }));
    expect(screen.getByText(/only when its checks passed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'TODO notes' }));
    fireEvent.change(screen.getByLabelText('Never touch'), { target: { value: 'db/migrations/**\n.env, secrets/*' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls).toContainEqual([
        'save',
        { goal: 'Ship v2', enabled: true, everyMinutes: 60, start: 'auto', finish: 'merge', neverTouch: ['db/migrations/**', '.env', 'secrets/*'], looksAt: ['issues', 'checks'] },
      ])
    );
  });

  it('offers goals this repository invites when there is none yet', async () => {
    current = { ...current, config: null };
    (window as unknown as { api: { sentinel: Record<string, unknown> } }).api.sentinel.goalIdeas = async () => ['tests', 'readme'];
    render(<SentinelOverlay />);
    act(() => {
      window.dispatchEvent(new CustomEvent('vlm:open-sentinel'));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Keep the tests green, and add tests where the code has none' }));
    expect((screen.getByLabelText('What should this project become?') as HTMLTextAreaElement).value).toBe('Keep the tests green, and add tests where the code has none');
    expect(screen.queryByRole('button', { name: /README/ })).toBeNull();
  });

  it('shows everything it proposed and how each ended', async () => {
    (window as unknown as { api: { sentinel: Record<string, unknown> } }).api.sentinel.history = async () => [
      proposal({ id: 'h1', title: 'Add CSV test', state: 'started', outcome: 'landed' }),
      proposal({ id: 'h2', title: 'Rewrite in Rust', state: 'dismissed', dismissReason: 'wrong' }),
    ];
    render(<SentinelOverlay />);
    act(() => {
      window.dispatchEvent(new CustomEvent('vlm:open-sentinel'));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'What it has done' }));
    expect(await screen.findByText('Add CSV test')).toBeTruthy();
    expect(screen.getByText('Added to your project')).toBeTruthy();
    expect(screen.getByText(/Wrong idea/)).toBeTruthy();
  });

  it('shows why main refused it and stays open', async () => {
    (window as unknown as { api: { sentinel: { save: unknown } } }).api.sentinel.save = async () => ({ ok: false, reason: 'A goal is at most 2000 characters.' });
    render(<SentinelOverlay />);
    act(() => {
      window.dispatchEvent(new CustomEvent('vlm:open-sentinel'));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe('A goal is at most 2000 characters.');
  });
});

describe("a runner's sentinel", () => {
  const remoteCalls: unknown[][] = [];
  const stubRemote = (get: () => Promise<SentinelView>): void => {
    (window as unknown as { api: Record<string, unknown> }).api.remote = {
      sentinelGet: get,
      sentinelCall: async (name: string, c: unknown) => {
        remoteCalls.push([name, c]);
        return current;
      },
    };
  };

  it('shows the goal it keeps and answers its proposals on that runner', async () => {
    remoteCalls.length = 0;
    stubRemote(async () => current);
    const { RunnerSentinel } = await import('./RunnerSentinel');
    render(<RunnerSentinel runner="box" />);
    expect(await screen.findByText('Make the CSV export reliable')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(remoteCalls).toContainEqual(['box', { action: 'start', id: 'p1' }]));
    expect(screen.getByText(/^Last looked/)).toBeTruthy();
    expect(screen.getByText(/^This week: 5 proposed/)).toBeTruthy();
  });

  it('shows nothing for a runner that has no sentinel', async () => {
    stubRemote(async () => {
      throw new Error("Error invoking remote method 'remote:sentinel-get': Error: no sentinel on this host");
    });
    const { RunnerSentinel } = await import('./RunnerSentinel');
    const { container } = render(<RunnerSentinel runner="old" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe('');
  });

  it("edits a runner's settings there, and never offers to merge into its checkout", async () => {
    remoteCalls.length = 0;
    stubRemote(async () => ({ ...current, config: null }));
    render(<SentinelOverlay />);
    act(() => {
      window.dispatchEvent(new CustomEvent('vlm:open-sentinel', { detail: { runner: 'box' } }));
    });
    expect(await screen.findByText('Sentinel on box')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Add it to my project (merge)' })).toBeNull();
    fireEvent.change(screen.getByLabelText('What should this project become?'), { target: { value: 'Keep CI green' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Open a pull request (PR)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(remoteCalls).toContainEqual([
        'box',
        { action: 'save', config: { goal: 'Keep CI green', enabled: true, everyMinutes: 180, start: 'ask', finish: 'pr', neverTouch: [], looksAt: ['issues', 'checks', 'markers'] } },
      ])
    );
  });
});

describe('the welcome screen', () => {
  it('offers a goal in a repository whose sentinel has none, and not once it has one', async () => {
    const { SuggestedTasks } = await import('./HubCenter');
    (window as unknown as { api: Record<string, unknown> }).api.suggestions = { get: async () => [] };
    current = { ...current, config: null };
    const opened: unknown[] = [];
    const on = (e: Event): void => {
      opened.push(e.type);
    };
    window.addEventListener('vlm:open-sentinel', on);
    const { unmount } = render(<SuggestedTasks workspaceRoot="C:/repo" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Give this project a goal' }));
    window.removeEventListener('vlm:open-sentinel', on);
    expect(opened).toEqual(['vlm:open-sentinel']);
    unmount();
    current = { ...current, config: CONFIG };
    const { container } = render(<SuggestedTasks workspaceRoot="C:/repo" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe('');
  });
});

describe('the tasks list', () => {
  it('marks a task the sentinel started on its own', async () => {
    const { TasksSection } = await import('./TasksSection');
    current = { ...current, proposals: [proposal({ state: 'started', taskId: 'auto-1', startedBy: 'sentinel' }), proposal({ id: 'p2', state: 'started', taskId: 'mine-1', startedBy: 'user' })] };
    useBackground.setState({
      tasks: [
        { id: 'auto-1', prompt: 'Handle quotes', status: 'running', createdAt: T0, mode: 'agent', recentOutput: [] },
        { id: 'mine-1', prompt: 'Mine', status: 'running', createdAt: T0, mode: 'agent', recentOutput: [] },
      ] as unknown as BackgroundTaskSummary[],
    } as never);
    render(<TasksSection />);
    expect(await screen.findAllByLabelText('The sentinel started this on its own')).toHaveLength(1);
  });
});
