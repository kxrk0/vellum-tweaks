import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { AutomationsOverlay } from './AutomationsOverlay';
import { useChat } from '@/stores/chat';
import type { AutomationDraft, AutomationSaveResult, AutomationView } from '@shared/types';

/**
 * The panel is where an automation is trusted or not, so the tests hold what
 * it has to say: when each one runs, in words; why the last run could not
 * start; and that the form sends exactly the trigger the user picked.
 */

const T0 = new Date(2026, 8, 24, 10, 30).getTime();

let items: AutomationView[];
const saved: AutomationDraft[] = [];
let saveAnswer: AutomationSaveResult;

function view(over: Partial<AutomationView>): AutomationView {
  return {
    id: 'a1',
    name: 'Nightly triage',
    prompt: 'Run the tests.',
    trigger: { kind: 'daily', at: '09:00' },
    mode: 'ask',
    enabled: true,
    createdAt: T0,
    armedAt: T0,
    nextRunAt: T0 + 22.5 * 3_600_000,
    running: false,
    ...over,
  };
}

beforeEach(() => {
  cleanup();
  saved.length = 0;
  items = [
    view({}),
    view({ id: 'a2', name: 'Review commits', trigger: { kind: 'on-commit' }, nextRunAt: null, lastRunAt: T0 - 3_600_000, lastError: 'Open a workspace before dispatching background tasks.' }),
  ];
  saveAnswer = { ok: true, automation: view({ id: 'a3', name: 'Hourly' }) };
  useChat.setState({ workspaceRoot: 'C:/repo' });
  (window as unknown as { api: unknown }).api = {
    automations: {
      list: async () => items,
      save: async (draft: AutomationDraft) => {
        saved.push(draft);
        return saveAnswer;
      },
      remove: async () => true,
      setEnabled: async () => null,
      runNow: async () => null,
      onChanged: () => () => {},
    },
    background: { onUpdate: () => () => {} },
  };
});

function open(): void {
  render(<AutomationsOverlay />);
  fireEvent(window, new CustomEvent('vlm:open-automations'));
}

describe('AutomationsOverlay', () => {
  it('is closed until /automations asks for it', () => {
    render(<AutomationsOverlay />);
    expect(screen.queryByText('Automations')).toBeNull();
  });

  it('says when each one runs in words, and why the last run could not start', async () => {
    open();
    expect(await screen.findByText('Every day at 09:00')).toBeTruthy();
    expect(screen.getByText('After each commit on the current branch')).toBeTruthy();
    expect(screen.getByText('Open a workspace before dispatching background tasks.')).toBeTruthy();
    expect(screen.getByText('Not run yet')).toBeTruthy();
  });

  it('sends the trigger the user picked, and shows a refusal where the form is', async () => {
    items = [];
    open();
    await screen.findByText(/No automations for this project yet/);
    fireEvent.click(screen.getAllByRole('button', { name: 'New automation' })[0]!);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Hourly' } });
    fireEvent.change(screen.getByLabelText('What it does'), { target: { value: 'Check the build.' } });
    fireEvent.click(screen.getByRole('radio', { name: 'On a timer' }));
    fireEvent.change(screen.getByLabelText('Every'), { target: { value: '60' } });
    saveAnswer = { ok: false, reason: 'An automation runs at most every 15 minutes.' };
    fireEvent.click(screen.getByRole('button', { name: 'Save automation' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'An automation runs at most every 15 minutes.');
    expect(saved[0]).toEqual({ name: 'Hourly', prompt: 'Check the build.', trigger: { kind: 'every', minutes: 60 }, mode: 'agent', enabled: true });
  });

  it('sends an issue watcher with its label, in agent mode, and names the label on the row', async () => {
    items = [];
    open();
    await screen.findByText(/No automations for this project yet/);
    fireEvent.click(screen.getAllByRole('button', { name: 'New automation' })[0]!);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Triage' } });
    fireEvent.change(screen.getByLabelText('What it does'), { target: { value: 'Keep fixes small.' } });
    fireEvent.click(screen.getByRole('radio', { name: 'On labelled issues' }));
    expect((screen.getByLabelText('Label') as HTMLInputElement).value).toBe('vellum');
    fireEvent.change(screen.getByLabelText('Label'), { target: { value: 'agent-ok' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save automation' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toEqual({ name: 'Triage', prompt: 'Keep fixes small.', trigger: { kind: 'issue-label', label: 'agent-ok' }, mode: 'agent', enabled: true });
  });

  it('asks for a project before offering to make one', async () => {
    useChat.setState({ workspaceRoot: null });
    open();
    expect(await screen.findByText(/Open a project first/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'New automation' })).toBeNull());
  });
});
