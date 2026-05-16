import { createElement as h, useEffect, useState, type ReactElement } from 'react';
import { Box, Text } from 'ink';
import TextInput from 'ink-text-input';
import { preferredBorderStyle } from '../themes';

interface PromptProps {
  busy: boolean;
  onSubmit: (text: string) => void;
}

/**
 * Prompt — bordered single-line input with a `>` cursor prefix and a
 * right-aligned live token-estimate chip once the draft exceeds 24
 * chars. Submits trimmed value on Enter; ignores empty submits.
 *
 * For Phase 1 we use a simple char/4 token heuristic instead of pulling
 * gpt-tokenizer into the render hot path — keeps Ink redraws under 1ms.
 */
export function Prompt(props: PromptProps): ReactElement {
  const [value, setValue] = useState('');
  const [tokens, setTokens] = useState(0);

  useEffect(() => {
    setTokens(Math.max(Math.ceil(value.length / 4), value.split(/\s+/).filter(Boolean).length));
  }, [value]);

  function handleSubmit(submitted: string): void {
    const trimmed = submitted.trim();
    if (!trimmed) return;
    setValue('');
    props.onSubmit(trimmed);
  }

  if (props.busy) {
    return h(
      Box,
      { borderStyle: preferredBorderStyle(), borderColor: 'gray', paddingX: 1, width: 84 },
      h(Text, { color: 'gray' }, '› '),
      h(Text, { dimColor: true, italic: true }, 'working…')
    );
  }

  return h(
    Box,
    { borderStyle: preferredBorderStyle(), borderColor: 'gray', paddingX: 1, width: 84 },
    h(Text, { color: 'gray' }, '› '),
    h(
      Box,
      { flexGrow: 1 },
      h(TextInput, {
        value,
        onChange: setValue,
        onSubmit: handleSubmit,
        placeholder: 'Type a message — / for slash, @ for files',
      })
    ),
    value.length > 24 &&
      h(Box, { marginLeft: 2 }, h(Text, { dimColor: true }, `~${tokens} tok`))
  );
}
