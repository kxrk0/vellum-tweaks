import {
  createElement as h,
  useState,
  type ReactElement,
} from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { getProviderInfo } from '../bridge/provider-catalog';
import { readSecret, maskKey } from '../bridge/secret-store';
import { preferredBorderStyle, preferredCardWidth } from '../themes';
import type { ProviderId } from '../types';

interface KeyDialogProps {
  provider: ProviderId;
  onSubmit(key: string): void;
  onCancel(): void;
}

/**
 * KeyDialog — focused API-key input modal. Same shell as
 * ProviderDialog / ModelDialog (title + esc + bordered card) but
 * scoped to a single TextInput with `mask: '•'` so the key is never
 * shown on screen. Esc cancels back to wherever the parent opened
 * this from.
 *
 * If a key is already saved for the provider, it's pre-filled (also
 * masked) so the user can hit Enter to confirm without retyping.
 */
export function KeyDialog(props: KeyDialogProps): ReactElement {
  const info = getProviderInfo(props.provider);
  const existing = readSecret(props.provider);
  const [value, setValue] = useState(existing);

  useInput((_input, key) => {
    if (key.escape) props.onCancel();
  });

  if (!info) {
    return h(
      Box,
      { borderStyle: preferredBorderStyle(), borderColor: 'red', padding: 1, marginTop: 1 },
      h(Text, { color: 'red' }, `Unknown provider: ${props.provider}`)
    );
  }

  if (info.envVar === '') {
    // Local providers — bounce straight through with no key.
    setTimeout(() => props.onSubmit(''), 0);
    return h(Box, null);
  }

  function handleSubmit(submitted: string): void {
    const trimmed = submitted.trim();
    if (!trimmed) return;
    props.onSubmit(trimmed);
  }

  return h(
    Box,
    {
      borderStyle: preferredBorderStyle(),
      borderColor: 'gray',
      flexDirection: 'column',
      paddingX: 2,
      paddingY: 1,
      width: preferredCardWidth(),
      marginTop: 1,
    },
    h(
      Box,
      { justifyContent: 'space-between' },
      h(
        Box,
        null,
        h(Text, { color: 'white', bold: true }, 'API key '),
        h(Text, { dimColor: true }, `· ${info.label}`)
      ),
      h(Text, { dimColor: true }, 'esc')
    ),
    h(
      Box,
      { marginTop: 1, flexDirection: 'column' },
      h(Text, { dimColor: true }, info.envVar),
      h(
        Box,
        {
          borderStyle: preferredBorderStyle(),
          borderColor: 'gray',
          paddingX: 1,
          marginTop: 0,
        },
        h(TextInput, {
          value,
          onChange: setValue,
          onSubmit: handleSubmit,
          placeholder: info.envVar,
          mask: '•',
        })
      ),
      existing
        ? h(
            Text,
            { dimColor: true },
            `current: ${maskKey(existing)} (Enter to keep, type to replace)`
          )
        : h(Text, { dimColor: true, italic: true }, info.hint)
    )
  );
}
