/**
 * Host bridge — typed wrapper around the Electron contextBridge API.
 *
 * `window.api` is exposed by src/preload/index.ts. This file is the only
 * place in the renderer that touches `window.api`; everywhere else uses
 * `host.send(...)` and `host.subscribe(...)`.
 *
 * The `VellumCodeApi` shape lives in `@shared/preload-api` — both the
 * preload (with `satisfies VellumCodeApi`) and the renderer (via
 * `declare global` below) type against it. Drift is a compile error.
 */

import type { ModeId, ProviderId, AgentEvent } from './types';
import type { RichContentBlock, ModelMetadataMsg } from '@shared/types';
import type { VellumCodeApi } from '@shared/preload-api';

/** Re-exported for renderer consumers that already import from `@/lib/host`. */
export type { ModelMetadataMsg } from '@shared/types';

export type HostMessage =
  | { type: 'init'; state: InitState }
  | { type: 'agent-event'; event: AgentEvent }
  | { type: 'state-patch'; patch: Partial<UiState> }
  | { type: 'configured-providers'; providers: ProviderId[] }
  | { type: 'models-list'; provider: ProviderId; models: ModelMetadataMsg[] }
  | { type: 'toast'; tone: 'info' | 'success' | 'error'; message: string };

export interface InitState extends UiState {
  version: string;
}

export interface UiState {
  mode: ModeId;
  provider: ProviderId;
  model: string;
  configuredProviders: ProviderId[];
  workspaceRoot: string | null;
  busy: boolean;
}

declare global {
  interface Window {
    api: VellumCodeApi;
  }
}

class Host {
  private listeners = new Set<(msg: HostMessage) => void>();
  private unsubAgentEvents: (() => void) | null = null;

  constructor() {
    if (typeof window !== 'undefined' && window.api) {
      this.unsubAgentEvents = window.api.chat.onAgentEvent((event) => {
        this.dispatch({ type: 'agent-event', event });
      });
    }
  }

  private dispatch(msg: HostMessage): void {
    for (const fn of this.listeners) {
      try { fn(msg); } catch { /* listener errors don't break the bus */ }
    }
  }

  send(msg: RendererAction): void {
    if (typeof window === 'undefined' || !window.api) return;
    const api = window.api;
    switch (msg.type) {
      case 'send-message':
        void api.chat.sendMessage(msg.text);
        break;
      case 'send-rich-message':
        void api.chat.sendRichMessage(msg.blocks);
        break;
      case 'abort':
        void api.chat.abort();
        break;
      case 'reset-chat':
        void api.chat.reset();
        break;
      case 'change-mode':
        void api.chat.changeMode(msg.mode);
        break;
      case 'change-model':
        void api.chat.changeModel(msg.provider, msg.model);
        break;
      case 'set-api-key':
        void api.secrets.setKey(msg.provider, msg.key).then(async () => {
          const providers = await api.secrets.listConfigured();
          this.dispatch({ type: 'configured-providers', providers });
          this.dispatch({
            type: 'toast',
            tone: 'success',
            message: `${msg.provider} API key saved.`
          });
        });
        break;
      case 'delete-api-key':
        void api.secrets.deleteKey(msg.provider).then(async () => {
          const providers = await api.secrets.listConfigured();
          this.dispatch({ type: 'configured-providers', providers });
          this.dispatch({
            type: 'toast',
            tone: 'info',
            message: `${msg.provider} API key removed.`
          });
        });
        break;
      case 'list-models':
        void api.models.list(msg.provider).then((models) => {
          this.dispatch({ type: 'models-list', provider: msg.provider, models });
        });
        break;
      case 'request-init':
        void this.bootstrap();
        break;
      case 'open-folder':
        void api.workspace.openFolder().then((root) => {
          if (root) {
            this.dispatch({
              type: 'state-patch',
              patch: { workspaceRoot: root }
            });
          }
        });
        break;
      case 'open-external':
        window.open(msg.url, '_blank');
        break;
    }
  }

  private async bootstrap(): Promise<void> {
    if (typeof window === 'undefined' || !window.api) return;
    const api = window.api;
    const [configuredProviders, workspaceRoot, settings] = await Promise.all([
      api.secrets.listConfigured(),
      api.workspace.getCurrent(),
      api.appSettings.get().catch(() => null)
    ]);
    this.dispatch({
      type: 'init',
      state: {
        mode: 'agent',
        provider: (settings?.lastProvider as ProviderId) ?? 'anthropic',
        model: settings?.lastModel ?? 'claude-sonnet-4-6',
        configuredProviders,
        workspaceRoot,
        busy: false,
        version: '0.1.0'
      }
    });
  }

  subscribe(fn: (msg: HostMessage) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

/** Actions the renderer sends to main. */
export type RendererAction =
  | { type: 'send-message'; text: string }
  | { type: 'send-rich-message'; blocks: RichContentBlock[] }
  | { type: 'abort' }
  | { type: 'reset-chat' }
  | { type: 'change-mode'; mode: ModeId }
  | { type: 'change-model'; provider: ProviderId; model: string }
  | { type: 'set-api-key'; provider: ProviderId; key: string }
  | { type: 'delete-api-key'; provider: ProviderId }
  | { type: 'list-models'; provider: ProviderId }
  | { type: 'request-init' }
  | { type: 'open-folder' }
  | { type: 'open-external'; url: string };

export const host = new Host();
