import { describe, it, expect } from 'vitest';
import { AuditExporter } from './exporter';
import type { ChatPersistence } from '../persistence/chat-store';

interface Msg {
  role: 'user' | 'assistant';
  content: unknown;
}

function makeExporter(messages: Msg[]): AuditExporter {
  const fake = {
    getChat: () => ({
      id: 's1',
      title: 'Test session',
      workspaceId: 'ws',
      created: 1_700_000_000_000,
      updated: 1_700_000_100_000,
      model: 'claude-opus-4-8',
      messageCount: messages.length,
    }),
    loadHistory: () => messages,
  } as unknown as ChatPersistence;
  return new AuditExporter(fake);
}

describe('AuditExporter.exportSession — tool failure attribution', () => {
  it('marks the tool call whose id matches the errored result, not the last call (the regression)', async () => {
    const messages: Msg[] = [
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'a.ts' } },
          { type: 'tool_use', id: 't2', name: 'write_to_file', input: { path: 'b.ts' } },
        ],
      },
      {
        role: 'user',
        content: [
          // The FIRST tool (t1) errored; the second (t2) succeeded.
          { type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'boom' },
          { type: 'tool_result', tool_use_id: 't2', is_error: false, content: 'ok' },
        ],
      },
    ];
    const audit = await makeExporter(messages).exportSession('s1');
    const t1 = audit.toolCalls.find((c) => c.id === 't1');
    const t2 = audit.toolCalls.find((c) => c.id === 't2');
    expect(t1?.success).toBe(false); // the call that actually errored
    expect(t2?.success).toBe(true); // NOT flagged just for being last
  });

  it('leaves all calls successful when no tool_result errors', async () => {
    const messages: Msg[] = [
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'x', name: 'list_files', input: {} }],
      },
      {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'x', is_error: false, content: 'ok' }],
      },
    ];
    const audit = await makeExporter(messages).exportSession('s1');
    expect(audit.toolCalls.every((c) => c.success)).toBe(true);
  });

  it('records file changes for write tools and compose_changes', async () => {
    const messages: Msg[] = [
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'w', name: 'write_to_file', input: { path: 'new.ts' } },
          { type: 'tool_use', id: 'r', name: 'replace_in_file', input: { path: 'edit.ts' } },
          {
            type: 'tool_use',
            id: 'c',
            name: 'compose_changes',
            input: { changes: [{ path: 'one.ts' }, { path: 'two.ts' }] },
          },
        ],
      },
    ];
    const audit = await makeExporter(messages).exportSession('s1');
    const paths = audit.fileChanges.map((f) => f.path).sort();
    expect(paths).toEqual(['edit.ts', 'new.ts', 'one.ts', 'two.ts']);
    expect(audit.fileChanges.find((f) => f.path === 'new.ts')?.action).toBe('write');
    expect(audit.fileChanges.find((f) => f.path === 'edit.ts')?.action).toBe('replace');
  });

  it('toMarkdown renders the ✗ marker for a failed call', async () => {
    const messages: Msg[] = [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'q', name: 'execute_command', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'q', is_error: true, content: 'fail' }] },
    ];
    const exporter = makeExporter(messages);
    const audit = await exporter.exportSession('s1');
    const md = exporter.toMarkdown(audit);
    expect(md).toContain('| execute_command | 0 | ✗ |');
  });
});
