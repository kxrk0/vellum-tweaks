import { createElement as h, useEffect, useState, type ReactElement } from 'react';
import { Text } from 'ink';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const FRAME_MS = 100;

interface SpinnerProps {
  /** Optional one-word label. Default: just the dot. */
  label?: string | undefined;
  color?: string | undefined;
}

/**
 * Spinner — 10-frame braille dot pulse on a 100ms tick. Cheap render
 * loop; one component manages its own setInterval and tears it down
 * on unmount so multiple in-flight spinners stay independent.
 */
export function Spinner(props: SpinnerProps): ReactElement {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setFrame((f) => (f + 1) % FRAMES.length), FRAME_MS);
    return () => clearInterval(id);
  }, []);
  const glyph = FRAMES[frame] ?? '⠋';
  return h(
    Text,
    { color: props.color ?? 'gray' },
    glyph,
    props.label ? ` ${props.label}` : ''
  );
}
