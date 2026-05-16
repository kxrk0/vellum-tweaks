import {
  createElement as h,
  Fragment,
  useState,
  type ReactElement,
} from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { PROVIDERS, getProviderInfo, type ProviderInfo } from '../bridge/provider-catalog';
import { saveSecret, readSecret, maskKey } from '../bridge/secret-store';
import { preferredBorderStyle, preferredCardWidth } from '../themes';
import type { ProviderId } from '../types';

type WizardStep = 'provider' | 'apikey' | 'model';

interface SetupWizardProps {
  onComplete(cfg: { provider: ProviderId; apiKey: string; model: string }): void;
  onCancel?: () => void;
  /** Optional pre-seeded provider — jumps straight to API-key step. */
  initialProvider?: ProviderId | undefined;
}

/**
 * SetupWizard — shown when the user launches `vellum` without
 * `--provider` / `--model` AND no saved secrets are usable yet.
 *
 * Three steps:
 *   1. Provider picker  (↑/↓ + Enter, Esc cancels)
 *   2. API key input    (TextInput; pre-populated with masked existing
 *                        value when one is on file)
 *   3. Model picker     (↑/↓ + Enter; last entry = "Other (type)"
 *                        which switches to a free-form TextInput)
 *
 * On complete: the key is written to `~/.vellum/cli/secrets.json`
 * (0600 perms) and the parent App builds an AgentBridge with the
 * resulting (provider, model, key) tuple.
 */
export function SetupWizard(props: SetupWizardProps): ReactElement {
  const initial = props.initialProvider
    ? PROVIDERS.findIndex((p) => p.id === props.initialProvider)
    : -1;
  const [step, setStep] = useState<WizardStep>(props.initialProvider ? 'apikey' : 'provider');
  const [providerIdx, setProviderIdx] = useState(initial >= 0 ? initial : 0);
  const [providerId, setProviderId] = useState<ProviderId | null>(props.initialProvider ?? null);
  const [apiKey, setApiKey] = useState(props.initialProvider ? readSecret(props.initialProvider) : '');
  const [modelIdx, setModelIdx] = useState(0);
  const [modelCustom, setModelCustom] = useState('');
  const [customMode, setCustomMode] = useState(false);

  useInput((_input, key) => {
    if (key.escape) {
      props.onCancel?.();
      return;
    }
    if (step === 'provider') {
      if (key.upArrow) setProviderIdx((i) => Math.max(0, i - 1));
      else if (key.downArrow) setProviderIdx((i) => Math.min(PROVIDERS.length - 1, i + 1));
      else if (key.return) {
        const picked = PROVIDERS[providerIdx]!;
        setProviderId(picked.id);
        // Pre-populate apiKey from existing env / file so user sees
        // a "press Enter to confirm" affordance.
        const existing = readSecret(picked.id);
        setApiKey(existing);
        // For ollama, jump straight to model picker.
        setStep(picked.envVar === '' ? 'model' : 'apikey');
      }
      return;
    }
    if (step === 'model' && !customMode) {
      const info = getProviderInfo(providerId!)!;
      const options = [...info.models, 'Other (type custom id)'];
      if (key.upArrow) setModelIdx((i) => Math.max(0, i - 1));
      else if (key.downArrow) setModelIdx((i) => Math.min(options.length - 1, i + 1));
      else if (key.return) {
        if (modelIdx === options.length - 1) {
          setCustomMode(true);
        } else {
          finish(info, options[modelIdx]!);
        }
      }
      return;
    }
  });

  function finish(info: ProviderInfo, model: string): void {
    if (info.envVar) saveSecret(info.id, apiKey);
    props.onComplete({ provider: info.id, apiKey, model });
  }

  function handleApiKeySubmit(value: string): void {
    setApiKey(value);
    setStep('model');
  }

  function handleCustomModelSubmit(value: string): void {
    const v = value.trim();
    if (!v) return;
    const info = getProviderInfo(providerId!);
    if (!info) return;
    finish(info, v);
  }

  return h(
    Box,
    {
      borderStyle: preferredBorderStyle(),
      borderColor: 'white',
      flexDirection: 'column',
      paddingX: 2,
      paddingY: 1,
      width: preferredCardWidth(),
      marginTop: 1,
    },
    h(Text, { color: 'white', bold: true }, 'Setup — pick a provider, drop in a key, choose a model'),
    h(Text, { dimColor: true }, '↑/↓ to navigate · Enter to confirm · Esc to skip'),
    h(Box, { marginTop: 1, flexDirection: 'column' }, ...renderBody(step)),
  );

  function renderBody(s: WizardStep): ReactElement[] {
    if (s === 'provider') {
      return [
        h(Text, { key: 'h', color: 'gray' }, 'Provider:'),
        ...PROVIDERS.map((p, i) => {
          const active = i === providerIdx;
          return h(
            Box,
            { key: p.id, justifyContent: 'space-between' },
            h(
              Text,
              { color: active ? 'white' : 'gray', bold: active },
              active ? '› ' : '  ',
              p.label
            ),
            h(Text, { dimColor: true }, p.envVar || '(local)')
          );
        }),
        h(
          Text,
          { key: 'hint', dimColor: true, italic: true },
          PROVIDERS[providerIdx]?.hint ?? ''
        ),
      ];
    }
    if (s === 'apikey') {
      const info = getProviderInfo(providerId!)!;
      const existing = readSecret(info.id);
      return [
        h(
          Text,
          { key: 'h', color: 'gray' },
          `API key for ${info.label}`,
          existing ? h(Text, { dimColor: true }, `  (existing: ${maskKey(existing)})`) : null
        ),
        h(
          Box,
          {
            key: 'in',
            borderStyle: preferredBorderStyle(),
            borderColor: 'gray',
            paddingX: 1,
            marginTop: 0,
          },
          h(TextInput, {
            value: apiKey,
            onChange: setApiKey,
            onSubmit: handleApiKeySubmit,
            placeholder: info.envVar,
            mask: '•',
          })
        ),
        h(Text, { key: 'hint', dimColor: true, italic: true }, info.hint),
      ];
    }
    if (s === 'model') {
      const info = getProviderInfo(providerId!)!;
      if (customMode) {
        return [
          h(Text, { key: 'h', color: 'gray' }, `Custom model id for ${info.label}:`),
          h(
            Box,
            {
              key: 'in',
              borderStyle: preferredBorderStyle(),
              borderColor: 'gray',
              paddingX: 1,
            },
            h(TextInput, {
              value: modelCustom,
              onChange: setModelCustom,
              onSubmit: handleCustomModelSubmit,
              placeholder: 'e.g. my-finetune-1',
            })
          ),
        ];
      }
      const options = [...info.models, 'Other (type custom id)'];
      return [
        h(Text, { key: 'h', color: 'gray' }, `Model for ${info.label}:`),
        ...options.map((m, i) => {
          const active = i === modelIdx;
          return h(
            Text,
            { key: m, color: active ? 'white' : 'gray', bold: active },
            active ? '› ' : '  ',
            m
          );
        }),
      ];
    }
    return [];
  }
}

/** Re-exported helper for the App boot path. */
export function hasUsableConfig(provider: ProviderId | undefined, model: string | undefined): boolean {
  if (!provider || !model) return false;
  const info = getProviderInfo(provider);
  if (!info) return false;
  if (info.envVar === '') return true; // local
  return Boolean(readSecret(provider));
}

export { Fragment };
