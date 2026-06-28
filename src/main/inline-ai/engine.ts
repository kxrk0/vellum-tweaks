import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { app } from 'electron';
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import type { SecretStore } from '../secrets';
import type { ProviderId } from '@shared/types';

export interface InlineEditRequest {
  filePath: string;
  language: string;
  /** Full file content (so the model sees full context). */
  fullContent: string;
  /** The selected range. */
  selection: { startLine: number; endLine: number; startCol: number; endCol: number };
  /** The selected text (extract). */
  selectedText: string;
  /** User's instruction. */
  prompt: string;
  /** Provider/model overrides; default to user's primary. */
  provider?: ProviderId;
  model?: string;
}

export interface InlineEditResponse {
  /** Replacement text for the selected range. */
  replacement: string;
  /** Optional explanation. */
  rationale?: string;
  /** Provider+model used. */
  provider: string;
  model: string;
}

const CONFIG_FILENAME = 'inline-ai-config.json';

interface InlineAIConfig {
  provider: ProviderId | 'auto';
  model: string;
}

const DEFAULT_CONFIG: InlineAIConfig = {
  provider: 'auto',
  model: ''
};

const SYSTEM_PROMPT =
  'You are an inline code editor. The user has selected a range of code and wants you to modify it. ' +
  'Output ONLY the replacement code — no markdown fences, no explanation, no leading/trailing blank lines beyond what the original had. ' +
  'Match the surrounding style exactly.';

function buildUserMessage(req: InlineEditRequest): string {
  const { startLine, endLine } = req.selection;
  return [
    `File: ${req.filePath} (${req.language})`,
    '',
    `Selection (lines ${startLine}-${endLine}):`,
    '```' + req.language,
    req.selectedText,
    '```',
    '',
    'Surrounding context (full file):',
    '```' + req.language,
    req.fullContent,
    '```',
    '',
    `Instruction: ${req.prompt}`,
    '',
    'Output the replacement now.'
  ].join('\n');
}

export class InlineAIEngine {
  private config: InlineAIConfig = { ...DEFAULT_CONFIG };
  private readonly configPath: string;

  constructor(private readonly secrets: SecretStore) {
    this.configPath = path.join(app.getPath('userData'), CONFIG_FILENAME);
  }

  async init(): Promise<void> {
    try {
      const data = await fs.readFile(this.configPath, 'utf-8');
      const parsed = JSON.parse(data) as Partial<InlineAIConfig>;
      this.config = { ...DEFAULT_CONFIG, ...parsed };
    } catch {
      // First launch — keep defaults.
    }
  }

  async edit(req: InlineEditRequest, signal: AbortSignal): Promise<InlineEditResponse> {
    const providerHint = req.provider ?? (this.config.provider === 'auto' ? undefined : this.config.provider as ProviderId);
    const modelHint = req.model ?? (this.config.model || undefined);

    const resolved = await this.resolveProvider(providerHint);
    if (!resolved) {
      throw new Error('No AI provider configured. Add an API key in Settings first.');
    }

    const { providerName, model: resolvedModel, apiKey } = resolved;
    const model = modelHint ?? resolvedModel;
    const userMessage = buildUserMessage(req);

    let replacement: string;

    try {
      if (providerName === 'anthropic') {
        replacement = await this.callAnthropic(apiKey, model, userMessage, signal);
      } else {
        const baseURL = this.openAIBaseURL(providerName);
        replacement = await this.callOpenAI(apiKey, model, baseURL, userMessage, signal);
      }
    } catch (err) {
      const e = err as { name?: string; message?: string };
      if (e.name === 'AbortError' || signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      throw err;
    }

    return {
      replacement: replacement.trim(),
      provider: providerName,
      model
    };
  }

  private async resolveProvider(hint?: ProviderId): Promise<{
    providerName: string;
    model: string;
    apiKey: string;
  } | null> {
    if (hint) {
      const apiKey = await this.secrets.getApiKey(hint);
      if (apiKey) {
        return { providerName: hint, model: this.defaultModelFor(hint), apiKey };
      }
    }

    // Auto: walk preference order
    const preference: Array<{ id: ProviderId; model: string }> = [
      { id: 'anthropic', model: 'claude-sonnet-4-6' },
      { id: 'openai', model: 'gpt-4o-mini' },
      { id: 'google', model: 'gemini-2.0-flash' },
      { id: 'openrouter', model: 'anthropic/claude-sonnet-4-6' },
      { id: 'groq', model: 'llama-3.3-70b-versatile' },
      { id: 'deepseek', model: 'deepseek-chat' },
      { id: 'ollama', model: 'gpt-oss:20b-cloud' }
    ];

    for (const { id, model } of preference) {
      const apiKey = await this.secrets.getApiKey(id);
      if (apiKey) return { providerName: id, model, apiKey };
    }

    return null;
  }

  private defaultModelFor(provider: ProviderId): string {
    const map: Record<ProviderId, string> = {
      anthropic: 'claude-sonnet-4-6',
      openai: 'gpt-4o-mini',
      google: 'gemini-2.0-flash',
      openrouter: 'anthropic/claude-sonnet-4-6',
      groq: 'llama-3.3-70b-versatile',
      deepseek: 'deepseek-chat',
      ollama: 'gpt-oss:20b-cloud'
    };
    return map[provider];
  }

  private openAIBaseURL(provider: string): string {
    const map: Record<string, string> = {
      openai: 'https://api.openai.com/v1',
      google: 'https://generativelanguage.googleapis.com/v1beta/openai',
      openrouter: 'https://openrouter.ai/api/v1',
      groq: 'https://api.groq.com/openai/v1',
      deepseek: 'https://api.deepseek.com/v1',
      ollama: 'https://ollama.com/v1'
    };
    return map[provider] ?? 'https://api.openai.com/v1';
  }

  private async callAnthropic(apiKey: string, model: string, userMessage: string, signal: AbortSignal): Promise<string> {
    const client = new Anthropic({ apiKey });
    const response = await client.messages.create(
      {
        model,
        max_tokens: 4096,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userMessage }]
      },
      { signal }
    );
    const block = response.content[0];
    if (!block || block.type !== 'text') return '';
    return block.text;
  }

  private async callOpenAI(apiKey: string, model: string, baseURL: string, userMessage: string, signal: AbortSignal): Promise<string> {
    const client = new OpenAI({ apiKey, baseURL });
    const response = await client.chat.completions.create(
      {
        model,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userMessage }
        ]
      },
      { signal }
    );
    return response.choices[0]?.message?.content ?? '';
  }
}
