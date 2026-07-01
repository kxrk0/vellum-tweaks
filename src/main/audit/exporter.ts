import fs from 'node:fs/promises';
import type { ChatPersistence } from '../persistence/chat-store';

export interface SessionAudit {
  sessionId: string;
  title: string;
  workspaceRoot: string;
  startedAt: number;
  endedAt: number;
  modelsUsed: string[];
  totalTurns: number;
  fileChanges: { path: string; turnIndex: number; action: string }[];
  toolCalls: { id: string; name: string; turnIndex: number; success: boolean }[];
  reasoning: string[];
  alternatives: string[];
  signoffs: { gate: string; passed: boolean; ts: number }[];
}

const FILE_WRITE_TOOLS = new Set(['write_to_file', 'replace_in_file', 'compose_changes']);

function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return (content as Array<{ type?: string; text?: string }>)
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text!)
    .join('\n');
}

export class AuditExporter {
  constructor(private chatPersistence: ChatPersistence) {}

  async exportSession(sessionId: string): Promise<SessionAudit> {
    const session = this.chatPersistence.getChat(sessionId);
    if (!session) throw new Error(`Session ${sessionId} not found`);

    const messages = this.chatPersistence.loadHistory(sessionId);

    const modelsSet = new Set<string>();
    if (session.model) modelsSet.add(session.model);

    const fileChanges: SessionAudit['fileChanges'] = [];
    const toolCalls: SessionAudit['toolCalls'] = [];
    const reasoning: string[] = [];
    const alternatives: string[] = [];
    const signoffs: SessionAudit['signoffs'] = [];

    let turnIndex = 0;

    for (const msg of messages) {
      if (msg.role === 'assistant') {
        const text = extractTextFromContent(msg.content);
        if (text) {
          reasoning.push(text);
          const lines = text.split('\n');
          for (const line of lines) {
            const lower = line.toLowerCase();
            if (lower.includes('alternatively') || lower.includes('i considered')) {
              alternatives.push(line.trim());
            }
          }
        }

        if (Array.isArray(msg.content)) {
          for (const block of msg.content as Array<Record<string, unknown>>) {
            if (block['type'] !== 'tool_use') continue;
            const toolName = typeof block['name'] === 'string' ? block['name'] : 'unknown';
            const toolUseId = typeof block['id'] === 'string' ? block['id'] : '';
            toolCalls.push({ id: toolUseId, name: toolName, turnIndex, success: true });

            if (FILE_WRITE_TOOLS.has(toolName)) {
              const input = block['input'] as Record<string, unknown> | undefined;
              if (input) {
                if (toolName === 'compose_changes') {
                  const changes = input['changes'];
                  if (Array.isArray(changes)) {
                    for (const c of changes as Array<Record<string, unknown>>) {
                      const p = typeof c['path'] === 'string' ? c['path'] : '';
                      if (p) fileChanges.push({ path: p, turnIndex, action: 'write' });
                    }
                  }
                } else {
                  const p = typeof input['path'] === 'string' ? input['path'] : '';
                  const action = toolName === 'write_to_file' ? 'write' : 'replace';
                  if (p) fileChanges.push({ path: p, turnIndex, action });
                }
              }
            }
          }
        }

        turnIndex++;
      } else if (msg.role === 'user') {
        // Capture tool_result errors to mark tool calls as failed.
        if (Array.isArray(msg.content)) {
          for (const block of msg.content as Array<Record<string, unknown>>) {
            if (block['type'] === 'tool_result' && block['is_error'] === true) {
              // Mark the tool call whose id matches this result as failed. The
              // old code used `find(() => true)` on the reversed list, which
              // ignored the id and flagged the LAST call overall — wrong whenever
              // an earlier call in a parallel batch was the one that errored.
              const toolUseId = block['tool_use_id'];
              if (typeof toolUseId === 'string') {
                const match = toolCalls.find((tc) => tc.id === toolUseId);
                if (match) match.success = false;
              }
            }
          }
        }
      }
    }

    return {
      sessionId,
      title: session.title,
      workspaceRoot: session.workspaceId,
      startedAt: session.created,
      endedAt: session.updated,
      modelsUsed: [...modelsSet],
      totalTurns: turnIndex,
      fileChanges,
      toolCalls,
      reasoning,
      alternatives,
      signoffs
    };
  }

  toMarkdown(audit: SessionAudit): string {
    const fmt = (ts: number): string =>
      new Date(ts).toLocaleString('en-US', {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      });

    const lines: string[] = [
      `# Session Audit: ${audit.title}`,
      '',
      `**Workspace:** ${audit.workspaceRoot}`,
      `**Duration:** ${fmt(audit.startedAt)} — ${fmt(audit.endedAt)}`,
      `**Models:** ${audit.modelsUsed.length ? audit.modelsUsed.join(', ') : 'unknown'}`,
      `**Turns:** ${audit.totalTurns}`,
      '',
      `## File changes (${audit.fileChanges.length})`,
      ''
    ];

    if (audit.fileChanges.length === 0) {
      lines.push('_No file changes recorded._');
    } else {
      for (const fc of audit.fileChanges) {
        lines.push(`- \`${fc.path}\` (turn ${fc.turnIndex}, ${fc.action})`);
      }
    }

    lines.push('', `## Tool calls (${audit.toolCalls.length})`, '');
    if (audit.toolCalls.length === 0) {
      lines.push('_No tool calls recorded._');
    } else {
      lines.push('| Tool | Turn | Result |', '|------|------|--------|');
      for (const tc of audit.toolCalls) {
        lines.push(`| ${tc.name} | ${tc.turnIndex} | ${tc.success ? '✓' : '✗'} |`);
      }
    }

    lines.push('', '## Reasoning', '');
    if (audit.reasoning.length === 0) {
      lines.push('_No reasoning recorded._');
    } else {
      lines.push(audit.reasoning.join('\n\n'));
    }

    lines.push('', '## Alternatives considered', '');
    if (audit.alternatives.length === 0) {
      lines.push('_None detected._');
    } else {
      for (const a of audit.alternatives) {
        lines.push(`- ${a}`);
      }
    }

    lines.push('', '## Signoffs', '');
    if (audit.signoffs.length === 0) {
      lines.push('_No signoffs recorded._');
    } else {
      for (const s of audit.signoffs) {
        lines.push(`- [${s.passed ? 'x' : ' '}] ${s.gate}`);
      }
    }

    return lines.join('\n');
  }

  async saveAs(audit: SessionAudit, filePath: string): Promise<void> {
    const md = this.toMarkdown(audit);
    await fs.writeFile(filePath, md, 'utf-8');
  }
}
