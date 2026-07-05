import { ipcMain } from 'electron';
import { IPC } from '../../shared/ipc-channels';
import type { CouncilAnswer, CouncilRequest, ProviderId } from '../../shared/types';
import { getProvider } from '../providers/registry';
import type { SecretStore } from '../secrets';
import type { WorkspaceService } from '../workspace/service';

const COUNCIL_SEATS = 3;
const COUNCIL_TIMEOUT_MS = 90_000;
const COUNCIL_MAX_TOKENS = 1400;

const COUNCIL_SYSTEM = [
  'You are one voice on a model council giving a second opinion on a coding question.',
  'Answer with your best approach: the key decision, concrete steps with file-level specificity where possible, and the main risk you see.',
  'Be concise (under ~300 words), be opinionated, and disagree with obvious approaches when you see a better one.',
  'Plain markdown only — you have no tools and cannot touch the workspace.',
].join(' ');

/** Collect a provider stream into plain text, honouring a hard timeout. */
async function collectAnswer(
  providerId: ProviderId,
  model: string,
  apiKey: string,
  prompt: string
): Promise<string> {
  const provider = getProvider(providerId);
  if (!provider) throw new Error(`Unknown provider: ${providerId}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COUNCIL_TIMEOUT_MS);
  try {
    let text = '';
    const stream = provider.stream(
      {
        model,
        system: COUNCIL_SYSTEM,
        messages: [{ role: 'user', content: prompt }],
        maxTokens: COUNCIL_MAX_TOKENS,
        signal: controller.signal,
      },
      apiKey
    );
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') text += chunk.text;
    }
    return text.trim();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Model council — the same prompt answered by up to three configured models
 * in parallel. Seat one is the chat's active model; the remaining seats are
 * filled from other configured providers (their catalogue flagship). The
 * renderer compares answers side by side and feeds the chosen approach back
 * into the ordinary agent turn — council advises, the main agent executes.
 */
export function registerCouncilHandlers(
  secrets: SecretStore,
  workspace: WorkspaceService
): void {
  ipcMain.handle(IPC.Council.Run, async (_e, req: CouncilRequest): Promise<CouncilAnswer[]> => {
    const root = workspace.getRoot() ?? undefined;
    const configured = await secrets.listConfiguredProviders(root);

    // Seat the active model first, then other configured providers.
    const seats: Array<{ provider: ProviderId; model: string }> = [
      { provider: req.primary.provider, model: req.primary.model },
    ];
    for (const p of configured) {
      if (seats.length >= COUNCIL_SEATS) break;
      if (p === req.primary.provider) continue;
      const catalogue = getProvider(p)?.models ?? [];
      const flagship = catalogue[0]?.id;
      if (flagship) seats.push({ provider: p, model: flagship });
    }

    const answers = await Promise.all(
      seats.map(async (seat): Promise<CouncilAnswer> => {
        const started = Date.now();
        try {
          const apiKey = (await secrets.getApiKey(seat.provider, root)) ?? '';
          const text = await collectAnswer(seat.provider, seat.model, apiKey, req.prompt);
          return { provider: seat.provider, model: seat.model, text, ms: Date.now() - started };
        } catch (err) {
          return {
            provider: seat.provider,
            model: seat.model,
            text: '',
            ms: Date.now() - started,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      })
    );
    return answers;
  });
}
