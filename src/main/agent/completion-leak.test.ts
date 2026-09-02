import { describe, expect, it } from 'vitest';
import { extractCompletionLeak, salvageCompletionLeak } from './completion-leak';

describe('extractCompletionLeak', () => {
  it('detects a single-line leak after prose (the observed gpt-oss shape)', () => {
    const text = 'Selam.\n**Result:** Greeting completed.\n\n{ "command_to_run": "", "result": "Selam." }';
    const leak = extractCompletionLeak(text);
    expect(leak).not.toBeNull();
    expect(leak!.find).toBe('\n\n{ "command_to_run": "", "result": "Selam." }');
    expect(leak!.input).toEqual({ result: 'Selam.' });
    expect(leak!.strong).toBe(true);
    expect(text.slice(0, text.length - leak!.find.length)).toBe(
      'Selam.\n**Result:** Greeting completed.'
    );
  });

  it('detects a leak that is the entire message', () => {
    const leak = extractCompletionLeak('{"result": "Done.", "command_to_run": ""}');
    expect(leak).not.toBeNull();
    expect(leak!.find).toBe('{"result": "Done.", "command_to_run": ""}');
    expect(leak!.input.result).toBe('Done.');
    expect(leak!.strong).toBe(true);
  });

  it('marks a bare {result} object as weak (ambiguous with real JSON output)', () => {
    const leak = extractCompletionLeak('{"result": "Done."}');
    expect(leak).not.toBeNull();
    expect(leak!.strong).toBe(false);
  });

  it('detects a pretty-printed multiline leak', () => {
    const json = '{\n  "result": "All tests pass.",\n  "command_to_run": "npm test"\n}';
    const leak = extractCompletionLeak(`Summary above.\n\n${json}`);
    expect(leak).not.toBeNull();
    expect(leak!.input).toEqual({ result: 'All tests pass.', command_to_run: 'npm test' });
    expect(leak!.strong).toBe(true);
  });

  it('drops an empty command_to_run value but still flags strong', () => {
    const leak = extractCompletionLeak('{ "command_to_run": "  ", "result": "ok" }');
    expect(leak!.input).toEqual({ result: 'ok' });
    expect(leak!.strong).toBe(true);
  });

  it('ignores JSON inside an open code fence', () => {
    const text = 'Example:\n```json\n{ "result": "not a leak", "command_to_run": "" }';
    expect(extractCompletionLeak(text)).toBeNull();
  });

  it('ignores a fenced example introduced with a colon, even with the signature and the fence closed', () => {
    // The colon is the signal: a block that is INTRODUCED is being shown. The
    // fenced leak (see the salvage suite) follows a heading, not an intro.
    const text = 'Example:\n```json\n{ "result": "not a leak", "command_to_run": "" }\n```';
    expect(extractCompletionLeak(text)).toBeNull();
  });

  it('does not let an inline ``` mention in prose flip fence parity', () => {
    // A single inline "```" mentioned mid-sentence must NOT be counted as a
    // fence opener — the trailing object is genuinely unfenced and detectable.
    const text = 'Wrap code in ``` when quoting.\n\n{ "result": "ok", "command_to_run": "" }';
    const leak = extractCompletionLeak(text);
    expect(leak).not.toBeNull();
    expect(leak!.strong).toBe(true);
  });

  it('ignores objects with extra keys', () => {
    expect(extractCompletionLeak('{ "result": "x", "other": 1 }')).toBeNull();
  });

  it('ignores objects whose result is not a string', () => {
    expect(extractCompletionLeak('{ "result": 42 }')).toBeNull();
  });

  it('ignores JSON that does not end the message', () => {
    expect(extractCompletionLeak('{ "result": "x" }\nAnd more prose.')).toBeNull();
  });

  it('ignores JSON that starts mid-line', () => {
    expect(extractCompletionLeak('The object { "result": "x" }')).toBeNull();
  });

  it('ignores arrays and plain text', () => {
    expect(extractCompletionLeak('[1, 2, 3]')).toBeNull();
    expect(extractCompletionLeak('A normal answer.')).toBeNull();
  });

  it('tolerates trailing whitespace after the closing brace', () => {
    const leak = extractCompletionLeak('{ "result": "ok", "command_to_run": "" }\n');
    expect(leak).not.toBeNull();
  });
});

describe('salvageCompletionLeak', () => {
  it('strips the JSON and keeps the prose (the observed gpt-oss case)', () => {
    const text = 'Selam.\n**Result:** Greeting completed.\n\n{ "command_to_run": "", "result": "Selam." }';
    const s = salvageCompletionLeak(text);
    expect(s).not.toBeNull();
    expect(s!.replace).toBe('');
    expect(s!.rebuilt).toBe('Selam.\n**Result:** Greeting completed.');
  });

  it('leaves a bare {result} object untouched (ambiguous with real output)', () => {
    expect(salvageCompletionLeak('{"result": "ok"}')).toBeNull();
    expect(salvageCompletionLeak('Here it is:\n\n{"result": "ok"}')).toBeNull();
  });

  it('shows the result when the JSON was the whole message', () => {
    const s = salvageCompletionLeak('{"result": "Done fixing the bug.", "command_to_run": ""}');
    expect(s).not.toBeNull();
    expect(s!.rebuilt).toBe('Done fixing the bug.');
  });

  it('surfaces a non-empty command as a fenced suggestion', () => {
    const s = salvageCompletionLeak('{"result": "Build fixed.", "command_to_run": "npm test"}');
    expect(s).not.toBeNull();
    expect(s!.rebuilt).toBe('Build fixed.\n\n`npm test`');
  });

  it('re-shows result AND command after prose that omits them', () => {
    const s = salvageCompletionLeak(
      'Working on it.\n\n{"result": "The port must be 8080.", "command_to_run": "npm start"}'
    );
    expect(s).not.toBeNull();
    expect(s!.rebuilt).toBe('Working on it.\n\nThe port must be 8080.\n\n`npm start`');
  });

  it('does not duplicate a result the prose already states', () => {
    const s = salvageCompletionLeak(
      'The answer is 42.\n\n{"result": "The answer is 42.", "command_to_run": ""}'
    );
    expect(s!.rebuilt).toBe('The answer is 42.');
  });

  it('bails on a whole-message empty leak rather than emptying the turn', () => {
    // {result:""} with no command and no prose — stripping would leave an
    // empty assistant turn, which must never be appended.
    expect(salvageCompletionLeak('{"result": "", "command_to_run": ""}')).toBeNull();
  });

  it('keeps prose even when the empty leak carries nothing to surface', () => {
    const s = salvageCompletionLeak('All done.\n\n{"result": "", "command_to_run": ""}');
    expect(s).not.toBeNull();
    expect(s!.rebuilt).toBe('All done.');
  });

  it('surfaces a command even when result is empty', () => {
    const s = salvageCompletionLeak('{"result": "", "command_to_run": "npm run build"}');
    expect(s).not.toBeNull();
    expect(s!.rebuilt).toBe('`npm run build`');
  });

  it('returns null for a plain answer with no leak', () => {
    expect(salvageCompletionLeak('Just a normal reply.')).toBeNull();
  });

  it('strips a strong leak the model wrapped in a closed ```json fence at the end', () => {
    const text = 'Projeyi taradım; iki dosya görüldü.\n\n**Tamamlandı**\n\n```json\n{\n  "command_to_run": "",\n  "result": "Projede sadece AGENTS.md var."\n}\n```';
    const leak = extractCompletionLeak(text);
    expect(leak?.strong).toBe(true);
    expect(leak?.input.result).toBe('Projede sadece AGENTS.md var.');
    const salvaged = salvageCompletionLeak(text);
    expect(salvaged?.rebuilt).not.toContain('```');
    expect(salvaged?.rebuilt).toContain('iki dosya görüldü');
    expect(salvaged?.rebuilt).toContain('Projede sadece AGENTS.md var.');
  });

  it('leaves a fenced JSON that is not the completion signature alone', () => {
    const text = 'Here is the config:\n\n```json\n{\n  "name": "x",\n  "result": "y"\n}\n```';
    expect(extractCompletionLeak(text)).toBeNull();
  });
});
