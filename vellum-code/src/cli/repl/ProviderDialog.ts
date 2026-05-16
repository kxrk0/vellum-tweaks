import {
  createElement as h,
  useMemo,
  useState,
  type ReactElement,
} from 'react';
import { Box, Text, useInput } from 'ink';
import TextInput from 'ink-text-input';
import { PROVIDERS, type ProviderGroup, type ProviderInfo } from '../bridge/provider-catalog';
import { hasKey } from '../bridge/secret-store';
import { accentColor, preferredBorderStyle, preferredCardWidth } from '../themes';
import type { ProviderId } from '../types';

interface ProviderDialogProps {
  /** Currently active provider id — drawn with a ✓ glyph next to the label. */
  active?: ProviderId | undefined;
  onSelect(id: ProviderId): void;
  onCancel(): void;
}

const GROUPS: ProviderGroup[] = ['Popular', 'Other'];

interface Row {
  kind: 'group' | 'item';
  group?: ProviderGroup;
  provider?: ProviderInfo;
}

/**
 * ProviderDialog — modal-style provider picker that mirrors OpenCode's
 * "Connect a provider" overlay. Title row + esc hint, live search,
 * grouped items (Popular / Other), highlighted selection, ✓ check
 * on the currently active provider.
 *
 * Composed as a flat row list internally so Up/Down can jump straight
 * across groups (group headers are skipped automatically).
 */
export function ProviderDialog(props: ProviderDialogProps): ReactElement {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  const rows = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase();
    const out: Row[] = [];
    for (const group of GROUPS) {
      const inGroup = PROVIDERS.filter((p) => p.group === group).filter((p) =>
        q
          ? p.label.toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q) ||
            p.description.toLowerCase().includes(q)
          : true
      );
      if (inGroup.length === 0) continue;
      out.push({ kind: 'group', group });
      for (const p of inGroup) out.push({ kind: 'item', provider: p });
    }
    return out;
  }, [query]);

  // Indices of item rows (so cursor never lands on a group header).
  const itemIndices = useMemo(
    () => rows.map((r, i) => (r.kind === 'item' ? i : -1)).filter((i) => i >= 0),
    [rows]
  );

  useInput((_input, key) => {
    if (key.escape) {
      props.onCancel();
      return;
    }
    if (key.upArrow) {
      const pos = itemIndices.indexOf(cursor);
      if (pos > 0) setCursor(itemIndices[pos - 1]!);
      else if (itemIndices.length > 0) setCursor(itemIndices[itemIndices.length - 1]!);
      return;
    }
    if (key.downArrow) {
      const pos = itemIndices.indexOf(cursor);
      if (pos >= 0 && pos < itemIndices.length - 1) setCursor(itemIndices[pos + 1]!);
      else if (itemIndices.length > 0) setCursor(itemIndices[0]!);
      return;
    }
    if (key.return) {
      const row = rows[cursor];
      if (row?.kind === 'item' && row.provider) props.onSelect(row.provider.id);
      return;
    }
  });

  // Clamp cursor when the filter shrinks the row set.
  if (rows.length > 0 && rows[cursor]?.kind !== 'item') {
    const first = itemIndices[0];
    if (first !== undefined && first !== cursor) setCursor(first);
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
    // Header row: title + esc hint
    h(
      Box,
      { justifyContent: 'space-between' },
      h(Text, { color: 'white', bold: true }, 'Connect a provider'),
      h(Text, { dimColor: true }, 'esc')
    ),
    // Search input
    h(
      Box,
      { marginTop: 1 },
      h(Text, { dimColor: true }, 'Search '),
      h(
        Box,
        { flexGrow: 1 },
        h(TextInput, {
          value: query,
          onChange: setQuery,
          placeholder: '',
        })
      )
    ),
    // Grouped item list
    h(
      Box,
      { marginTop: 1, flexDirection: 'column' },
      ...rows.map((row, i) => {
        if (row.kind === 'group') {
          return h(
            Box,
            { key: `g-${row.group}`, marginTop: i === 0 ? 0 : 1 },
            h(Text, { color: accentColor(), bold: true }, row.group)
          );
        }
        const p = row.provider!;
        const active = i === cursor;
        const isCurrent = props.active === p.id;
        const tick = isCurrent ? '✓ ' : '  ';
        return h(
          Box,
          { key: p.id },
          h(
            Text,
            active
              ? { backgroundColor: 'yellow', color: 'black', bold: true }
              : { color: 'white' },
            tick,
            p.label,
            ' ',
            h(
              Text,
              active ? { backgroundColor: 'yellow', color: 'black' } : { dimColor: true },
              p.description
            ),
            keyStatusSuffix(p, active)
          )
        );
      })
    ),
    rows.length === 0 &&
      h(
        Box,
        { marginTop: 1 },
        h(Text, { dimColor: true, italic: true }, `(no provider matches "${query}")`)
      )
  );
}

function keyStatusSuffix(p: ProviderInfo, active: boolean): ReactElement | null {
  if (p.envVar === '') return null;
  const status = hasKey(p.id) ? ' · key set' : '';
  if (!status) return null;
  return h(
    Text,
    active ? { backgroundColor: 'yellow', color: 'black' } : { color: 'green', dimColor: true },
    status
  );
}
