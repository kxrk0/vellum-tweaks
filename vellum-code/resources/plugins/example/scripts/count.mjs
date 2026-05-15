// Vellum example plugin — count.mjs (v2 SDK script-tool sample)
//
// Bound by tools.json via:
//   { "id": "example_count", "script": "scripts/count.mjs", ... }
//
// The host calls `execute(input)` inside a worker_threads Worker with
// a 64 MB memory cap and the tool's timeoutMs as a hard kill ceiling.
// Return value must be a string OR { content, isError? }.

/**
 * @param {{ text: string }} input
 * @returns {{ content: string }}
 */
export function execute(input) {
  const text = typeof input?.text === 'string' ? input.text : '';
  const chars = text.length;
  const words = (text.match(/\S+/g) ?? []).length;
  const lines = text.split(/\r?\n/).length;
  return {
    content: `Counts:\n- chars: ${chars}\n- words: ${words}\n- lines: ${lines}`,
  };
}
