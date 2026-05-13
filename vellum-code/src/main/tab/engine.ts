import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app } from 'electron';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import type { SecretStore } from '../secrets';

const CONFIG_FILENAME = 'tab-config.json';

export interface TabRequest {
  /** Workspace-relative path. */
  path: string;
  /** Document language. */
  language: string;
  /** Current cursor offset in document. */
  offset: number;
  /** Lines before cursor — recent context (max ~50 lines). */
  prefix: string;
  /** Lines after cursor (max ~10 lines). */
  suffix: string;
  /** Optional DNA hints injected into the prompt. */
  dnaHint?: string;
  /** Recent file edits (last N changes summary). */
  recentEditsHint?: string;
}

export interface TabResponse {
  /** The suggested completion text. */
  text: string;
  /** Optional explanation — Vellum twist. */
  rationale?: string;
  /** Provider+model used. */
  provider: string;
  model: string;
  /** ms it took. */
  latencyMs: number;
}

export interface TabConfig {
  enabled: boolean;
  /** 'anthropic-haiku' | 'openai-gpt4o-mini' | 'google-flash' | 'auto'. */
  provider: string;
  /** Affects min-trigger context length + max suggestion length. */
  aggressiveness: 'off' | 'conservative' | 'balanced' | 'aggressive';
  /** Languages where Tab is enabled. Empty = all. */
  enabledLanguages: string[];
}

const DEFAULT_CONFIG: TabConfig = {
  enabled: true,
  provider: 'auto',
  aggressiveness: 'balanced',
  enabledLanguages: []
};

/** Maps aggressiveness to max_tokens. */
const MAX_TOKENS: Record<TabConfig['aggressiveness'], number> = {
  off: 0,
  conservative: 256,
  balanced: 512,
  aggressive: 1024
};

/** Minimum prefix length (chars) before we bother calling. */
const MIN_PREFIX: Record<TabConfig['aggressiveness'], number> = {
  off: Infinity,
  conservative: 80,
  balanced: 40,
  aggressive: 10
};

const SYSTEM_PROMPT =
  'You are a code-completion engine. Output ONLY the missing code that should follow the cursor. ' +
  'No prose, no explanation, no markdown fences. Stop at a natural boundary (end of line, end of statement, end of block). ' +
  'Match the surrounding style.';

function buildUserMessage(req: TabRequest): string {
  const lines: string[] = [`Language: ${req.language}`, `File: ${req.path}`];
  if (req.dnaHint) lines.push(req.dnaHint);
  if (req.recentEditsHint) lines.push(req.recentEditsHint);
  lines.push('', '[CURSOR_PREFIX]', req.prefix, '[CURSOR]', '[CURSOR_SUFFIX]', req.suffix, '', 'Output the completion now.');
  return lines.join('\n');
}

export class TabEngine {
  private config: TabConfig = { ...DEFAULT_CONFIG };
  private readonly configPath: string;
  /** Tracks the in-flight request so we can abort it on a new call. */
  private currentAbort: AbortController | null = null;

  constructor(private readonly secrets: SecretStore) {
    this.configPath = path.join(app.getPath('userData'), CONFIG_FILENAME);
  }

  /** Load persisted config; falls back to defaults silently. */
  async init(): Promise<void> {
    try {
      const data = await fs.readFile(this.configPath, 'utf-8');
      const parsed = JSON.parse(data) as Partial<TabConfig>;
      this.config = { ...DEFAULT_CONFIG, ...parsed };
    } catch {
      // First launch or corrupted — keep defaults.
    }
  }

  setConfig(cfg: TabConfig): void {
    this.config = cfg;
    fs.writeFile(this.configPath, JSON.stringify(cfg, null, 2), 'utf-8').catch(() => {});
  }

  getConfig(): TabConfig {
    return { ...this.config };
  }

  /**
   * Request a completion.
   * Returns null if: disabled, aggressiveness is 'off', language filter
   * excludes this file, prefix too short, or no key is available for the
   * selected provider.
   *
   * On a new call the previous in-flight request is aborted; if this
   * request itself is aborted (signal fired) we return null.
   */
  async complete(req: TabRequest, signal: AbortSignal): Promise<TabResponse | null> {
    const cfg = this.config;

    if (!cfg.enabled || cfg.aggressiveness === 'off') return null;

    if (
      cfg.enabledLanguages.length > 0 &&
      !cfg.enabledLanguages.includes(req.language)
    ) {
      return null;
    }

    if (req.prefix.length < MIN_PREFIX[cfg.aggressiveness]) return null;

    // Abort previous in-flight request.
    this.currentAbort?.abort();
    const abort = new AbortController();
    this.currentAbort = abort;

    // Propagate external signal into our abort controller.
    const onExternalAbort = (): void => abort.abort();
    signal.addEventListener('abort', onExternalAbort, { once: true });

    try {
      return await this.dispatch(req, abort.signal);
    } finally {
      signal.removeEventListener('abort', onExternalAbort);
      if (this.currentAbort === abort) this.currentAbort = null;
    }
  }

  private async dispatch(req: TabRequest, signal: AbortSignal): Promise<TabResponse | null> {
    const cfg = this.config;
    const maxTokens = MAX_TOKENS[cfg.aggressiveness];
    const userMessage = buildUserMessage(req);

    const provider = cfg.provider === 'auto'
      ? await this.resolveAutoProvider()
      : cfg.provider;

    if (!provider) return null;

    const t0 = Date.now();

    try {
      if (provider === 'anthropic-haiku') {
        return await this.callAnthropic(userMessage, maxTokens, signal, t0);
      }
      if (provider === 'openai-gpt4o-mini') {
        return await this.callOpenAI('gpt-4o-mini', 'https://api.openai.com/v1', 'openai', userMessage, maxTokens, signal, t0);
      }
      if (provider === 'google-flash') {
        return await this.callOpenAI(
          'gemini-2.0-flash',
          'https://generativelanguage.googleapis.com/v1beta/openai',
          'google',
          userMessage,
          maxTokens,
          signal,
          t0
        );
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return null;
      throw err;
    }

    return null;
  }

  /**
   * Walk the preference order: Anthropic Haiku → GPT-4o-mini → Gemini Flash.
   * Returns the first provider for which we have a configured key, or null.
   */
  private async resolveAutoProvider(): Promise<string | null> {
    const anthropicKey = await this.secrets.getApiKey('anthropic');
    if (anthropicKey) return 'anthropic-haiku';

    const openaiKey = await this.secrets.getApiKey('openai');
    if (openaiKey) return 'openai-gpt4o-mini';

    const googleKey = await this.secrets.getApiKey('google');
    if (googleKey) return 'google-flash';

    return null;
  }

  private async callAnthropic(
    userMessage: string,
    maxTokens: number,
    signal: AbortSignal,
    t0: number
  ): Promise<TabResponse | null> {
    const apiKey = await this.secrets.getApiKey('anthropic');
    if (!apiKey) return null;

    const model = 'claude-haiku-4-5-20251001';
    const client = new Anthropic({ apiKey });

    const msg = await client.messages.create(
      {
        model,
        max_tokens: maxTokens,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userMessage }]
      },
      { signal }
    );

    const block = msg.content[0];
    if (!block || block.type !== 'text') return null;

    return {
      text: block.text,
      provider: 'anthropic',
      model,
      latencyMs: Date.now() - t0
    };
  }

  private async callOpenAI(
    model: string,
    baseURL: string,
    providerId: string,
    userMessage: string,
    maxTokens: number,
    signal: AbortSignal,
    t0: number
  ): Promise<TabResponse | null> {
    const apiKeyProviderId = providerId as 'openai' | 'google';
    const apiKey = await this.secrets.getApiKey(apiKeyProviderId);
    if (!apiKey) return null;

    const client = new OpenAI({ apiKey, baseURL });

    const res = await client.chat.completions.create(
      {
        model,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userMessage }
        ]
      },
      { signal }
    );

    const text = res.choices[0]?.message?.content ?? '';
    if (!text) return null;

    return {
      text,
      provider: providerId,
      model,
      latencyMs: Date.now() - t0
    };
  }
}
