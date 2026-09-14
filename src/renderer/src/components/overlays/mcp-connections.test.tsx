import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { McpConnectionsOverlay } from './McpConnectionsOverlay';
import type { MCPServerConfig, MCPServerStatus } from '@shared/types';

/**
 * The panel replaced a pill that could only open settings AND assumed
 * "disconnected" until a broadcast arrived. Both halves are tested here: it
 * asks main for the real states, and its actions act.
 */

const calls: { name: string; arg: unknown }[] = [];

const configs: MCPServerConfig[] = [
  { name: 'github', transport: 'http', url: 'https://api.githubcopilot.com/mcp/', enabled: true },
  { name: 'local', transport: 'stdio', command: 'npx', args: ['-y', 'thing'], enabled: false }
];

const statuses: MCPServerStatus[] = [
  { name: 'github', state: 'connected', toolCount: 12 },
  { name: 'local', state: 'disconnected', toolCount: 0 }
];

beforeEach(() => {
  cleanup();
  calls.length = 0;
  (window as unknown as { api: unknown }).api = {
    mcp: {
      listServers: async () => configs,
      statuses: async () => statuses,
      listTools: async () => [
        { serverName: 'github', toolName: 'create_issue', description: 'Open an issue' }
      ],
      restart: async (name: string) => { calls.push({ name: 'restart', arg: name }); },
      saveServer: async (cfg: MCPServerConfig) => { calls.push({ name: 'saveServer', arg: cfg }); },
      onStatusUpdate: () => () => {}
    },
    mcpCatalog: { list: async () => [], install: async () => {} }
  };
});

function open(): void {
  render(<McpConnectionsOverlay />);
  fireEvent(window, new CustomEvent('vlm:open-mcp'));
}

describe('McpConnectionsOverlay', () => {
  it('is closed until /mcp asks for it', () => {
    render(<McpConnectionsOverlay />);
    expect(screen.queryByText('MCP connections')).toBeNull();
  });

  it('shows the state main reports, not an assumption', async () => {
    open();
    expect(await screen.findByText('github')).toBeTruthy();
    // The connected server's contribution, which the old pill could not say.
    expect(await screen.findByText('1 tools')).toBeTruthy();
    expect(screen.getByText('off')).toBeTruthy();
  });

  it('reconnect restarts that server', async () => {
    open();
    await screen.findByText('github');
    fireEvent.click(screen.getAllByLabelText('Reconnect')[0]!);
    await waitFor(() => expect(calls.some((c) => c.name === 'restart')).toBe(true));
    expect(calls.find((c) => c.name === 'restart')!.arg).toBe('github');
  });

  it('turning a server off PERSISTS the decision instead of stopping it once', async () => {
    open();
    await screen.findByText('github');
    fireEvent.click(screen.getByLabelText('Turn off'));
    await waitFor(() => expect(calls.some((c) => c.name === 'saveServer')).toBe(true));
    expect(calls.find((c) => c.name === 'saveServer')!.arg).toMatchObject({
      name: 'github',
      enabled: false
    });
  });

  it('expands a server to the tools it brought', async () => {
    open();
    fireEvent.click(await screen.findByText('github'));
    expect(await screen.findByText('create_issue')).toBeTruthy();
  });
});
