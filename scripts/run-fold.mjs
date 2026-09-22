/**
 * The eval runner's accounting, in one place that can be asked questions.
 *
 * Every number `npm run eval` prints comes from this fold over the agent's
 * NDJSON: the token counts, the tool totals, the fault rate, and the answer
 * the text checks are scored against. It lived inline inside `runAgent`, so
 * nothing could reach it — a defect in it could only be found by running a
 * whole eval against a deliberately broken harness and noticing the verdict
 * was wrong, which is exactly how `toolOutcomes` was found missing on
 * 2026-09-19. Lifted verbatim; `run-fold.test.mjs` is the point of it.
 */

/** @param {string} out NDJSON, one agent event per line. */
export function foldRunEvents(out) {
  let answer = '';
  let toolCalls = 0;
  const toolNames = [];
  /** One entry per settled call: the name, whether it errored, and
   *  its first line. `tool-called` reads this so a refused call is
   *  not scored as the tool having been used. */
  const toolOutcomes = [];
  const toolInputs = [];
  let toolErrors = 0;
  // Errors the harness owns. A command that ran and returned non-zero
  // (`exit`) is the world answering, and a refusal is the harness doing
  // its job; neither says the tool failed. This is the number to watch.
  let toolFaults = 0;
  const toolFaultInputs = [];
  // The first line of every failed tool result, with the tool's name: an
  // error RATE says a model struggles here, the text says with what.
  const toolErrorTexts = [];
  // What the model sent, by call id, so a fault can show its input.
  const inputsById = new Map();
  // The currency. This harness sends ~61 input tokens per output token, so
  // a change that saves the model a survey shows up here long before it
  // shows up in a pass rate — and until the agent emitted `token-usage`,
  // nothing measured here could see it at all.
  let pricing = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let modelTurns = 0;
  // The agent's own `error` events. Without them a run the provider refused
  // outright (a model outside the account's plan, a bad key) folded to an
  // empty answer with zero turns and scored as the MODEL failing the task.
  const agentErrors = [];
  const ANSWER_ARGS = { attempt_completion: 'result', ask_followup_question: 'question' };
  for (const line of out.split('\n')) {
    if (!line.trim()) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type === 'model-pricing') {
      pricing = { inputCostPerMTok: ev.inputCostPerMTok, outputCostPerMTok: ev.outputCostPerMTok };
    } else if (ev.type === 'token-usage') {
      inputTokens += ev.inputTokens ?? 0;
      outputTokens += ev.outputTokens ?? 0;
      cacheReadTokens += ev.cacheReadTokens ?? 0;
      modelTurns++;
    } else if (ev.type === 'error' && typeof ev.message === 'string') agentErrors.push(ev.message);
    else if (ev.type === 'text-delta' && typeof ev.text === 'string') answer += ev.text;
    else if (ev.type === 'tool-execute-start') {
      toolCalls++;
      if (ev.name) toolNames.push(ev.name);
      if (ev.name && ev.input && typeof ev.input === 'object') {
        toolInputs.push({ name: ev.name, input: ev.input });
        if (ev.id) inputsById.set(ev.id, ev.input);
      }
      const arg = ANSWER_ARGS[ev.name];
      const said = arg && ev.input ? ev.input[arg] : null;
      if (typeof said === 'string') answer += (answer ? '\n' : '') + said;
    } else if (ev.type === 'tool-execute-end') {
      const first = String(ev.result ?? '').split('\n').find((l) => l.trim()) ?? '';
      // Every settled call, success or not. `tool-called` reads this so a
      // refused call is not scored as the tool having been used.
      toolOutcomes.push({
        name: ev.name,
        isError: !!ev.isError,
        // `exit` and `refusal` are different answers to "did it run":
        // the first is the world saying no, the second is the harness
        // stopping it before it could.
        ...(ev.errorKind ? { errorKind: ev.errorKind } : {}),
        text: first,
      });
      if (!ev.isError) continue;
      toolErrors++;
      if (ev.errorKind !== 'exit' && ev.errorKind !== 'refusal') toolFaults++;
      toolErrorTexts.push(`${ev.name} [${ev.errorKind ?? 'fault'}]: ${first.slice(0, 160)}`);
      // A fault is the harness rejecting what the model sent; without the
      // input the rejection cannot be judged. Exits carry no input: the
      // command is in toolInputs and the output is the story.
      if (ev.errorKind !== 'exit' && ev.errorKind !== 'refusal' && inputsById.has(ev.id)) {
        toolFaultInputs.push({ name: ev.name, input: inputsById.get(ev.id), error: first.slice(0, 300) });
      }
    }
  }
  return {
    answer,
    toolCalls,
    toolNames,
    toolOutcomes,
    toolInputs,
    toolErrors,
    toolFaults,
    toolFaultInputs,
    toolErrorTexts,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    modelTurns,
    pricing,
    agentErrors,
  };
}
