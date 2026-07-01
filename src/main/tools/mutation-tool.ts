import type { Tool } from './types';

// ── mutant generation ─────────────────────────────────────────────────────────

interface Mutant {
  line: number;
  description: string;
  text: string;
}

function generateMutants(source: string): Mutant[] {
  const mutants: Mutant[] = [];
  const lines = source.split('\n');

  lines.forEach((line, i) => {
    const lineNum = i + 1;

    // Boolean literal flips
    if (/\btrue\b/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/\btrue\b/, 'false');
      mutants.push({ line: lineNum, description: 'true → false', text: next.join('\n') });
    }
    if (/\bfalse\b/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/\bfalse\b/, 'true');
      mutants.push({ line: lineNum, description: 'false → true', text: next.join('\n') });
    }

    // Comparison swaps
    if (/<=/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/<=/, '<');
      mutants.push({ line: lineNum, description: '<= → <', text: next.join('\n') });
    }
    if (/>=/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/>=/, '>');
      mutants.push({ line: lineNum, description: '>= → >', text: next.join('\n') });
    }
    if (/(?<![<>!])===/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/(?<![<>!])===/, '!==');
      mutants.push({ line: lineNum, description: '=== → !==', text: next.join('\n') });
    }
    if (/!==/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/!==/, '===');
      mutants.push({ line: lineNum, description: '!== → ===', text: next.join('\n') });
    }
    // Strict less-than that's NOT part of <= or =>
    if (/(?<![<>])<(?![=])/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/(?<![<>])<(?![=])/, '<=');
      mutants.push({ line: lineNum, description: '< → <=', text: next.join('\n') });
    }
    if (/(?<![<>])>(?![=])/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/(?<![<>])>(?![=])/, '>=');
      mutants.push({ line: lineNum, description: '> → >=', text: next.join('\n') });
    }

    // Off-by-one: +1 → +0
    if (/\+\s*1\b/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/\+\s*1\b/, '+0');
      mutants.push({ line: lineNum, description: '+1 → +0', text: next.join('\n') });
    }
    // Off-by-one: -1 → -0  (e.g. arr.length-1)
    if (/-\s*1\b/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/-\s*1\b/, '-0');
      mutants.push({ line: lineNum, description: '-1 → -0', text: next.join('\n') });
    }

    // Logical operator swaps
    if (/&&/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/&&/, '||');
      mutants.push({ line: lineNum, description: '&& → ||', text: next.join('\n') });
    }
    if (/\|\|/.test(line)) {
      const next = [...lines];
      next[i] = line.replace(/\|\|/, '&&');
      mutants.push({ line: lineNum, description: '|| → &&', text: next.join('\n') });
    }
  });

  return mutants;
}

// ── mutation_test_file tool ───────────────────────────────────────────────────

export const mutationTestTool: Tool = {
  capability: 'execute',
  destructive: false,
  definition: {
    name: 'mutation_test_file',
    description:
      'Run lightweight mutation testing on a file. Mutates code (boolean flips, ' +
      'off-by-one, comparison swaps, logical operator swaps) and reports which ' +
      'mutations survive the test suite. Capped at 20 mutants for speed. ' +
      'Always restores the original file afterward.',
    input_schema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Workspace-relative or absolute path to the file to mutate.'
        }
      },
      required: ['path']
    }
  },

  async execute(input, ctx) {
    if (!ctx.terminal) return { content: 'Terminal service unavailable.', isError: true };

    const filePath = String(input['path']);
    const cwd = ctx.workspace.getRoot() ?? process.cwd();

    let original: string;
    try {
      original = await ctx.workspace.readFile(filePath);
    } catch (err) {
      return {
        content: `Cannot read file "${filePath}": ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }

    const allMutants = generateMutants(original);
    const mutants = allMutants.slice(0, 20);

    if (mutants.length === 0) {
      return { content: 'No mutable patterns found in the file.' };
    }

    let survivors = 0;
    let killed = 0;
    const survivingResults: { line: number; mutation: string }[] = [];

    for (const mutant of mutants) {
      if (ctx.signal?.aborted) break;
      try {
        await ctx.workspace.writeFile(filePath, mutant.text);
        // No shell pipe: piping through `tail` made `result.code` the exit code
        // of `tail` (always 0), so every mutant looked like a survivor and the
        // score was always 0%. Run the suite directly so `code` is the real
        // test exit. We never read the output, so there's nothing to truncate.
        const result = await ctx.terminal.run(
          `npm test -- --findRelatedTests "${filePath}" --passWithNoTests`,
          cwd,
          { signal: ctx.signal, timeoutMs: 2 * 60 * 1000 }
        );
        // Clean exit → suite still passed despite the mutation → mutant SURVIVED.
        // Non-zero exit (a test failed) or a timeout → suite caught it → KILLED.
        if (!result.timedOut && result.code === 0) {
          survivors++;
          survivingResults.push({ line: mutant.line, mutation: mutant.description });
        } else {
          killed++;
        }
      } catch {
        // Treat test spawn failure as a kill — mutant didn't survive.
        killed++;
      }
    }

    // Always restore original.
    try {
      await ctx.workspace.writeFile(filePath, original);
    } catch (err) {
      return {
        content:
          `CRITICAL: Failed to restore original file after mutation testing. ` +
          `Manual restore required for "${filePath}".\n` +
          `Error: ${err instanceof Error ? err.message : String(err)}`,
        isError: true
      };
    }

    const total = mutants.length;
    const score =
      total > 0 ? Math.round(((total - survivors) / total) * 100) : 100;

    const header =
      `Mutation score: **${score}%** (${killed} killed, ${survivors} survived of ${total} mutants tested` +
      (allMutants.length > 20 ? `, ${allMutants.length - 20} not tested — capped at 20)` : ')');

    if (survivingResults.length === 0) {
      return { content: `${header}\n\nAll tested mutants were killed. Good coverage.` };
    }

    const details = survivingResults
      .map((r) => `- Line ${r.line}: \`${r.mutation}\` — **survived** (test didn't catch it)`)
      .join('\n');

    return { content: `${header}\n\n### Surviving Mutants\n\n${details}` };
  }
};
