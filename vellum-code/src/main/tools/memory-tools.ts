import type { Tool, ToolContext } from './types';

/**
 * save_to_memory — persist a named fact about this workspace to the
 * memory store. The agent should call this after:
 *   • The user corrects a wrong assumption ("actually we use yarn not npm").
 *   • A task succeeds and the approach is worth remembering.
 *   • The user states a preference or constraint about the project.
 *   • Any workspace-specific fact that would be useful to know next session.
 */
export const saveToMemoryTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'save_to_memory',
    description: [
      'Persist a named fact or note about this workspace to long-term memory.',
      '',
      'WHEN TO USE THIS TOOL:',
      '  • After a user correction ("actually we use X not Y") — save the correct fact immediately.',
      '  • After a task completes successfully — capture what approach worked.',
      '  • When the user states a project preference, constraint, or rule.',
      '  • When you discover a workspace-specific convention (build tool, test runner, stack, etc.).',
      '',
      'The memory is loaded automatically at the start of every future session for this workspace.',
      'Prefer concise, factual entries. Use type="feedback" for corrections, "project" for conventions.',
    ].join('\n'),
    input_schema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description:
            'Stable slug for this entry (lowercase, hyphens). Use a short noun phrase, e.g. "package-manager" or "test-runner". Re-using an existing id updates that entry in place.'
        },
        name: {
          type: 'string',
          description: 'Short title shown in the memory panel, e.g. "Package manager is yarn".'
        },
        description: {
          type: 'string',
          description: 'One-line summary shown in the index.'
        },
        body: {
          type: 'string',
          description: 'Full markdown content of this memory entry.'
        },
        type: {
          type: 'string',
          enum: ['user', 'feedback', 'project', 'reference'],
          description:
            'Category: "project" for conventions/stack facts, "feedback" for corrections, "user" for preferences, "reference" for external links/docs.'
        },
        pinned: {
          type: 'boolean',
          description: 'When true, this entry sorts to the top of the memory panel.'
        }
      },
      required: ['id', 'name', 'description', 'body']
    }
  },
  async execute(input, ctx: ToolContext) {
    if (!ctx.memory) {
      return { content: 'Memory store not available in this session.', isError: true };
    }
    try {
      const entry = await ctx.memory.save({
        id: input['id'] as string,
        name: input['name'] as string,
        description: input['description'] as string,
        body: input['body'] as string,
        type: (input['type'] as 'user' | 'feedback' | 'project' | 'reference' | undefined) ?? 'project',
        pinned: !!(input['pinned'] as boolean | undefined)
      });
      return { content: `Memory saved: "${entry.name}" (id: ${entry.id})` };
    } catch (err) {
      return {
        content: `Failed to save memory: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

/**
 * list_memory — enumerate all memory entries for the current workspace.
 */
export const listMemoryTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'list_memory',
    description:
      'List all memory entries stored for this workspace. Returns a summary of each entry including id, name, type, and description.',
    input_schema: {
      type: 'object',
      properties: {},
      required: []
    }
  },
  async execute(_input, ctx: ToolContext) {
    if (!ctx.memory) {
      return { content: 'Memory store not available in this session.', isError: true };
    }
    try {
      const idx = await ctx.memory.list();
      if (idx.entries.length === 0) {
        return { content: 'No memory entries for this workspace.' };
      }
      const lines = idx.entries.map((e) => {
        const pin = e.pinned ? '★ ' : '';
        return `- ${pin}[${e.id}] **${e.name}** (${e.type}) — ${e.description}`;
      });
      return { content: `Memory entries (${idx.entries.length}):\n\n${lines.join('\n')}` };
    } catch (err) {
      return {
        content: `Failed to list memory: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

/**
 * read_memory — read the full body of a single memory entry by id.
 */
export const readMemoryTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'read_memory',
    description:
      'Read the full content of a specific memory entry by its id. Use list_memory first to discover available ids.',
    input_schema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The entry id to read (e.g. "package-manager").'
        }
      },
      required: ['id']
    }
  },
  async execute(input, ctx: ToolContext) {
    if (!ctx.memory) {
      return { content: 'Memory store not available in this session.', isError: true };
    }
    const id = input['id'] as string;
    try {
      const entry = await ctx.memory.get(id);
      if (!entry) {
        return { content: `No memory entry found with id "${id}".`, isError: true };
      }
      return {
        content: [
          `# ${entry.name}`,
          `**id:** ${entry.id}  **type:** ${entry.type}  **pinned:** ${!!entry.pinned}`,
          `**description:** ${entry.description}`,
          '',
          entry.body
        ].join('\n')
      };
    } catch (err) {
      return {
        content: `Failed to read memory entry "${id}": ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};

/**
 * forget_memory — delete a memory entry by id.
 */
export const forgetMemoryTool: Tool = {
  capability: 'interact',
  destructive: false,
  definition: {
    name: 'forget_memory',
    description:
      'Delete a memory entry from this workspace. Use this when a previously saved fact is no longer accurate or relevant.',
    input_schema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The entry id to delete.'
        }
      },
      required: ['id']
    }
  },
  async execute(input, ctx: ToolContext) {
    if (!ctx.memory) {
      return { content: 'Memory store not available in this session.', isError: true };
    }
    const id = input['id'] as string;
    try {
      await ctx.memory.delete(id);
      return { content: `Memory entry "${id}" deleted.` };
    } catch (err) {
      return {
        content: `Failed to delete memory entry "${id}": ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }
  }
};
