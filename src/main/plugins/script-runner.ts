import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

/**
 * Run a plugin's `execute(input)` export inside a worker_threads Worker.
 *
 * v2 SDK boundaries:
 *  - Worker resource limits cap memory to 64 MB old / 16 MB young
 *  - `timeoutMs` enforces a hard kill (worker.terminate()) on overrun
 *  - Worker code is the harness below (eval'd as a string) — no separate
 *    bundle / build step needed
 *  - Plugin script is imported via dynamic import inside the worker;
 *    must export a function named `execute`
 *  - Input is passed via workerData (structured clone), so the script
 *    sees a plain object and there's no shell-substitution surface
 *  - Result must be JSON-serializable (structured clone). Returning
 *    a function / Symbol / etc. throws a postable error.
 *
 * Worker has access to Node built-ins by default. True FS / network
 * sandboxing is a v2.x ship — for now the trust model is the same as
 * any installed plugin: the user consented to the install.
 */
export interface PluginScriptResult {
  content: string;
  isError?: boolean;
}

const HARNESS_CODE = String.raw`
const { workerData, parentPort } = require('worker_threads');

(async () => {
  const reply = (msg) => parentPort && parentPort.postMessage(msg);
  try {
    const url = require('node:url').pathToFileURL(workerData.scriptPath).href;
    const mod = await import(url);
    if (typeof mod.execute !== 'function') {
      reply({ ok: false, error: 'plugin script must export an execute function' });
      return;
    }
    const out = await mod.execute(workerData.input);
    // Normalise: string or { content, isError? } accepted.
    if (typeof out === 'string') {
      reply({ ok: true, result: { content: out } });
    } else if (out && typeof out === 'object' && typeof out.content === 'string') {
      reply({ ok: true, result: { content: out.content, isError: !!out.isError } });
    } else {
      reply({ ok: false, error: 'execute() must return a string or an object with a content field' });
    }
  } catch (err) {
    reply({ ok: false, error: err && err.message ? String(err.message) : String(err) });
  }
})();
`;

export async function runPluginScript(
  scriptPath: string,
  input: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<PluginScriptResult> {
  return new Promise<PluginScriptResult>((resolve) => {
    const worker = new Worker(HARNESS_CODE, {
      eval: true,
      workerData: { scriptPath, input },
      resourceLimits: {
        maxOldGenerationSizeMb: 64,
        maxYoungGenerationSizeMb: 16,
      },
    });

    let settled = false;
    const settle = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      fn();
    };

    // External abort (user pressed /abort or the agent loop signalled cancel)
    // → terminate the worker immediately rather than waiting for the
    // timeoutMs ceiling.
    const onAbort = (): void => {
      settle(() => {
        void worker.terminate().catch(() => {});
        resolve({
          content: 'plugin script cancelled by abort signal.',
          isError: true,
        });
      });
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(() => {
      settle(() => {
        void worker.terminate().catch(() => {});
        signal?.removeEventListener('abort', onAbort);
        resolve({
          content: `plugin script timed out after ${Math.round(timeoutMs / 1000)}s.`,
          isError: true,
        });
      });
    }, timeoutMs);

    worker.on('message', (msg: { ok: boolean; result?: PluginScriptResult; error?: string }) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      settle(() => {
        void worker.terminate().catch(() => {});
        if (msg.ok && msg.result) {
          resolve(msg.result);
        } else {
          resolve({
            content: `plugin script error: ${msg.error ?? 'unknown'}`,
            isError: true,
          });
        }
      });
    });

    worker.on('error', (err) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      settle(() => {
        void worker.terminate().catch(() => {});
        resolve({
          content: `plugin script worker crashed: ${err.message}`,
          isError: true,
        });
      });
    });

    worker.on('exit', (code) => {
      if (code !== 0) {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        settle(() =>
          resolve({
            content: `plugin script worker exited with code ${code} (memory limit, possibly?)`,
            isError: true,
          })
        );
      }
    });
  });
}

// Suppress unused import warning when worker_threads runtime doesn't
// rely on pathToFileURL here directly (it's referenced inside HARNESS_CODE).
void pathToFileURL;
