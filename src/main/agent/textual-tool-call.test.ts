import { describe, it, expect } from 'vitest';
import { extractTextualToolCalls } from './textual-tool-call';

const KNOWN = new Set(['execute_command', 'read_file', 'update_plan']);

describe('extractTextualToolCalls — the Gemma 4 template in the text channel', () => {
  it('reads the call the screenshot showed, with its two string arguments', () => {
    const text =
      'İncelemeye başlıyorum. Önce git geçmişine bakacağım.\n' +
      '<tool_call:execute_command{command:<|">git log --oneline -n 15<|">,reason:<|">Son değişiklikleri anlamak için.<|">}<tool_call|>';
    const leak = extractTextualToolCalls(text, KNOWN);
    expect(leak?.calls).toEqual([
      { name: 'execute_command', input: { command: 'git log --oneline -n 15', reason: 'Son değişiklikleri anlamak için.' } },
    ]);
    expect(leak?.kept).toBe('İncelemeye başlıyorum. Önce git geçmişine bakacağım.');
    expect(leak?.find.startsWith('\n<tool_call:')).toBe(true);
  });

  it('keeps && and quotes inside a string argument intact', () => {
    const text = '<tool_call:execute_command{command:<|">git log --oneline -n 15 && ls -R "src"<|">}<tool_call|>';
    expect(extractTextualToolCalls(text, KNOWN)?.calls[0]?.input).toEqual({ command: 'git log --oneline -n 15 && ls -R "src"' });
  });

  it('reads bare values — numbers, booleans, arrays', () => {
    const text = '<tool_call:read_file{path:<|">src/a.ts<|">,start_line:1,end_line:200}<tool_call|>';
    expect(extractTextualToolCalls(text, KNOWN)?.calls[0]?.input).toEqual({ path: 'src/a.ts', start_line: 1, end_line: 200 });
    const list = '<tool_call:update_plan{steps:[{"title":"a","status":"pending"}]}<tool_call|>';
    expect(extractTextualToolCalls(list, KNOWN)?.calls[0]?.input).toEqual({ steps: [{ title: 'a', status: 'pending' }] });
  });

  it('takes several calls in one tail', () => {
    const text = 'Two reads.\n<tool_call:read_file{path:<|">a<|">}<tool_call|>\n<tool_call:read_file{path:<|">b<|">}<tool_call|>';
    const leak = extractTextualToolCalls(text, KNOWN);
    expect(leak?.calls.map((c) => c.input['path'])).toEqual(['a', 'b']);
    expect(leak?.kept).toBe('Two reads.');
  });

  it('leaves an unknown tool name alone rather than stripping prose on a guess', () => {
    expect(extractTextualToolCalls('<tool_call:make_coffee{size:<|">large<|">}<tool_call|>', KNOWN)).toBeNull();
  });

  it('keeps the prose the model typed between and after its calls', () => {
    const text = 'Plan first.\n<tool_call:read_file{path:<|">a<|">}<tool_call|>\nAnd then I will explain.';
    const leak = extractTextualToolCalls(text, KNOWN);
    expect(leak?.calls).toHaveLength(1);
    expect(leak?.replace).toBe('\nAnd then I will explain.');
    expect(leak?.kept).toBe('Plan first.\nAnd then I will explain.');
  });

  it('reads the second shape the screenshot showed — <call:name k:v/> with a sentence between two calls', () => {
    const text =
      'Plan:\n1. Create index.html\n' +
      '<call:update_plan steps:[{status:<|">in_progress<|">,title:<|">Create index.html for the game structure<|">},{status:<|">pending<|">,title:<|">Verify the game works<|">}]/>\n' +
      'Creating index.html.\n' +
      '<call:write_to_file content:<|"><!DOCTYPE html>\n<html lang="en"> <head> <meta charset="UTF-8" /> </head> <body><p>a, b [c]</p></body> </html><|">,path:<|">index.html<|">,reason:<|">Creating the main HTML structure.<|">/>';
    const leak = extractTextualToolCalls(text, new Set(['update_plan', 'write_to_file']));
    expect(leak?.calls.map((c) => c.name)).toEqual(['update_plan', 'write_to_file']);
    expect(leak?.calls[0]?.input).toEqual({
      steps: [
        { status: 'in_progress', title: 'Create index.html for the game structure' },
        { status: 'pending', title: 'Verify the game works' },
      ],
    });
    const write = leak?.calls[1]?.input as { content: string; path: string; reason: string };
    expect(write.path).toBe('index.html');
    expect(write.content.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(write.content).toContain('<meta charset="UTF-8" />');
    expect(write.reason).toBe('Creating the main HTML structure.');
    expect(leak?.kept).toBe('Plan:\n1. Create index.html\nCreating index.html.');
    expect(text.endsWith(leak!.find)).toBe(true);
  });

  it('is silent on ordinary prose that mentions the syntax', () => {
    expect(extractTextualToolCalls('Gemma writes <tool_call: tags sometimes.', KNOWN)).toBeNull();
    expect(extractTextualToolCalls('plain answer', KNOWN)).toBeNull();
  });
});
