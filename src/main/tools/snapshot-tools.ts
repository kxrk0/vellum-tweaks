import type { Tool, ToolContext, ToolResult } from './types';

/**
 * Temporal Rewind tools — rewind_to_turn, branch_from_turn, compare_turns.
 * All three require `snapshotStore` and `currentChatId` on ToolContext.
 */

export const rewindToTurnTool: Tool = {
  capability: 'execute',
  destructive: true,
  definition: {
    name: 'rewind_to_turn',
    description:
      'Restore the workspace to the exact file state it was in at the end of a previous turn. ' +
      'Files are overwritten; files that did not exist at that turn are deleted. ' +
      'The operation is irreversible unless you capture a new snapshot first.',
    input_schema: {
      type: 'object',
      properties: {
        turnIndex: {
          type: 'number',
          description:
            'Which user message to rewind to, 0-based (the first message in this ' +
            'conversation is 0). The workspace returns to the state it was in ' +
            'before that message was acted on.'
        }
      },
      required: ['turnIndex']
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const turnIndex = input['turnIndex'];
    if (typeof turnIndex !== 'number') {
      return { content: 'rewind_to_turn: turnIndex must be a number.', isError: true };
    }

    const { snapshotStore, currentChatId } = ctx;
    if (!snapshotStore || !currentChatId) {
      return {
        content: 'rewind_to_turn: snapshot engine is not available in this session.',
        isError: true
      };
    }

    // Checkpoints are the user-turn-indexed captures; the per-iteration ones
    // are indexed by agent-history length, which no caller can address.
    const snapshot = snapshotStore.getByTurn(currentChatId, turnIndex, 'checkpoint');
    if (!snapshot) {
      return {
        content: `rewind_to_turn: no checkpoint found for turn ${turnIndex}.`,
        isError: true
      };
    }

    const { restored, deleted, missing } = await snapshotStore.restore(snapshot.id);
    const missingNote = missing > 0 ? ` ${missing} skipped (blob missing).` : '';
    return {
      content: `Rewound to turn ${turnIndex}. ${restored} files restored, ${deleted} deleted.${missingNote}`
    };
  }
};

export const branchFromTurnTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'branch_from_turn',
    description:
      'Fork the current chat at a given turn, restore the workspace to that turn\'s file state, ' +
      'and return the new chat id. Useful for exploring alternative approaches from a known-good state.',
    input_schema: {
      type: 'object',
      properties: {
        turnIndex: {
          type: 'number',
          description: 'The turn number (0-based) to branch from.'
        },
        newTitle: {
          type: 'string',
          description: 'Optional title for the forked chat session.'
        }
      },
      required: ['turnIndex']
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const turnIndex = input['turnIndex'];
    const newTitle = typeof input['newTitle'] === 'string' ? input['newTitle'] : undefined;

    if (typeof turnIndex !== 'number') {
      return { content: 'branch_from_turn: turnIndex must be a number.', isError: true };
    }

    const { snapshotStore, currentChatId } = ctx;
    if (!snapshotStore || !currentChatId) {
      return {
        content: 'branch_from_turn: snapshot engine is not available in this session.',
        isError: true
      };
    }

    const { chatPersistence } = ctx;
    if (!chatPersistence) {
      return {
        content: 'branch_from_turn: chat persistence is not available in this session.',
        isError: true
      };
    }

    const snapshot = snapshotStore.getByTurn(currentChatId, turnIndex, 'checkpoint');
    if (!snapshot) {
      return {
        content: `branch_from_turn: no checkpoint found for turn ${turnIndex}.`,
        isError: true
      };
    }

    // Fork the chat THROUGH this turn — not the whole history. Passing
    // MAX_SAFE_INTEGER copied every later turn into the branch while the
    // workspace below gets rolled back to `turnIndex`, leaving the new chat's
    // transcript ahead of its files. The cut is the message before that user
    // turn, matching what the checkpoint restored; forkChat is pair-safe so a
    // tool-use boundary still pulls in its tool_result.
    const cutId = chatPersistence.messageIdBeforeUserTurn(currentChatId, turnIndex);
    const forked = chatPersistence.forkChat(
      currentChatId,
      cutId ?? Number.MAX_SAFE_INTEGER,
      newTitle
    );

    // Restore the workspace to the snapshot's state.
    await snapshotStore.restore(snapshot.id);

    return {
      content: `Branched from turn ${turnIndex}. New chat id: ${forked.id}. Workspace restored to that turn's state.`
    };
  }
};

export const compareTurnsTool: Tool = {
  capability: 'read',
  destructive: false,
  definition: {
    name: 'compare_turns',
    description:
      'Compare the workspace file state between two turns. Returns a per-file diff list ' +
      'showing which files were added, modified, deleted, or renamed.',
    input_schema: {
      type: 'object',
      properties: {
        turnIndexA: {
          type: 'number',
          description: 'The earlier turn number (0-based) to compare from.'
        },
        turnIndexB: {
          type: 'number',
          description: 'The later turn number (0-based) to compare to.'
        }
      },
      required: ['turnIndexA', 'turnIndexB']
    }
  },
  async execute(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
    const turnIndexA = input['turnIndexA'];
    const turnIndexB = input['turnIndexB'];

    if (typeof turnIndexA !== 'number' || typeof turnIndexB !== 'number') {
      return {
        content: 'compare_turns: turnIndexA and turnIndexB must be numbers.',
        isError: true
      };
    }

    const { snapshotStore, currentChatId } = ctx;
    if (!snapshotStore || !currentChatId) {
      return {
        content: 'compare_turns: snapshot engine is not available in this session.',
        isError: true
      };
    }

    const snapA = snapshotStore.getByTurn(currentChatId, turnIndexA);
    const snapB = snapshotStore.getByTurn(currentChatId, turnIndexB);

    if (!snapA) {
      return { content: `compare_turns: no snapshot found for turn ${turnIndexA}.`, isError: true };
    }
    if (!snapB) {
      return { content: `compare_turns: no snapshot found for turn ${turnIndexB}.`, isError: true };
    }

    const changes = snapshotStore.compare(snapA.id, snapB.id);

    if (changes.length === 0) {
      return {
        content: `No file changes between turn ${turnIndexA} and turn ${turnIndexB}.`
      };
    }

    const lines = [`Changes from turn ${turnIndexA} → turn ${turnIndexB}:`];
    for (const c of changes) {
      const icon =
        c.change === 'added'
          ? '+'
          : c.change === 'deleted'
          ? '-'
          : c.change === 'renamed'
          ? 'R'
          : 'M';
      lines.push(`  [${icon}] ${c.path}`);
    }

    return { content: lines.join('\n') };
  }
};
