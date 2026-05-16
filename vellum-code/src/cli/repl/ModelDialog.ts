import {
  createElement as h,
  useMemo,
  useState,
  type ReactElement,
} from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { getProviderInfo } from '../bridge/provider-catalog';
import { preferredBorderStyle, preferredCardWidth } from '../themes';
import type { ProviderId } from '../types';

interface ModelDialogProps {
  provider: ProviderId;
  active?: string | undefined;
  onSelect(modelId: string): void;
  onCancel(): void;
}

const CUSTOM_PLACEHOLDER = 'Other (type a custom model id)…';

/**
 * ModelDialog — provider-scoped model picker, OpenCode-style modal.
 * Same shell as ProviderDialog (title + esc + search + highlighted
 * selection), but the rows are the active provider's suggested models
 * plus an "Other …" escape hatch for free-form ids.
 *
 * Submitting the Other row turns the search input into a custom-id
 * field. Enter on the custom field finishes the flow.
 */
export function ModelDialog(props: ModelDialogProps): ReactElement {
  const info = getProviderInfo(props.provider);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [customMode, setCustomMode] = useState(false);
  const [customValue, setCustomValue] = useState('');

  const items = useMemo<string[]>(() => {
    if (!info) return [];
    const q = query.trim().toLowerCase();
    const filtered = info.models.filter((m) => (q ? m.toLowerCase().includes(q) : true));
    return [...filtered, CUSTOM_PLACEHOLDER];
  }, [info, query]);

  useInput((_input, key) => {
    if (key.escape) {
      if (customMode) {
        setCustomMode(false);
        return;
      }
      props.onCancel();
      return;
    }
    if (customMode) return; // TextInput owns Enter / arrows here
    if (key.upArrow) {
      setCursor((i) => (i > 0 ? i - 1 : items.length - 1));
      return;
    }
    if (key.downArrow) {
      setCursor((i) => (i < items.length - 1 ? i + 1 : 0));
      return;
    }
    if (key.return) {
      const picked = items[cursor];
      if (picked === CUSTOM_PLACEHOLDER) {
        setCustomMode(true);
        return;
      }
      if (picked) props.onSelect(picked);
    }
  });

  function handleCustomSubmit(value: string): void {
    const v = value.trim();
    if (!v) return;
    props.onSelect(v);
  }

  if (!info) {
    return h(
      Box,
      { borderStyle: preferredBorderStyle(), borderColor: 'red', padding: 1, marginTop: 1 },
      h(Text, { color: 'red' }, `Unknown provider: ${props.provider}`)
    );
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
        h(Text, { color: 'white', bold: true }, 'Choose a model '),
        h(Text, { dimColor: true }, `· ${info.label}`)
      ),
      h(Text, { dimColor: true }, 'esc')
    ),
    customMode
      ? h(
          Box,
          { marginTop: 1, flexDirection: 'column' },
          h(Text, { dimColor: true }, 'Custom model id:'),
          h(
            Box,
            {
              borderStyle: preferredBorderStyle(),
              borderColor: 'gray',
              paddingX: 1,
              marginTop: 0,
            },
            h(TextInput, {
              value: customValue,
              onChange: setCustomValue,
              onSubmit: handleCustomSubmit,
              placeholder: 'e.g. claude-sonnet-4-6 or my-finetune-1',
            })
          )
        )
      : h(
          Box,
          { marginTop: 1, flexDirection: 'column' },
          h(
            Box,
            { marginBottom: 1 },
            h(Text, { dimColor: true }, 'Search '),
            h(
              Box,
              { flexGrow: 1 },
              h(TextInput, { value: query, onChange: setQuery, placeholder: '' })
            )
          ),
          ...items.map((m, i) => {
            const active = i === cursor;
            const isCurrent = props.active === m;
            const tick = isCurrent ? '✓ ' : '  ';
            return h(
              Text,
              active
                ? { key: m, backgroundColor: 'yellow', color: 'black', bold: true }
                : { key: m, color: 'white' },
              tick,
              m
            );
          })
        )
  );
}
