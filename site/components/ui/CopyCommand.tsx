'use client';

import { useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { Copy, Check } from 'lucide-react';
import { colors, fonts, motion, radius, space } from '../../styles/tokens.stylex';

const styles = stylex.create({
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    height: '40px',
    paddingInline: space.md,
    borderRadius: radius.md,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.border,
    backgroundColor: colors.surface,
    maxWidth: '100%',
  },
  // `flex: none` matters: `text` below carries flex:1 so the command can
  // scroll, and applying both to the prompt made the two split the row and
  // centred the command in it.
  prompt: { flex: 'none', color: colors.inkMuted, userSelect: 'none' },
  text: {
    fontFamily: fonts.mono,
    fontSize: '13px',
    color: colors.ink,
    overflowX: 'auto',
    whiteSpace: 'nowrap',
    // The command is the point; let it scroll rather than shrink the button.
    flex: 1,
    minWidth: 0,
  },
  button: {
    flex: 'none',
    display: 'inline-grid',
    placeItems: 'center',
    width: '26px',
    height: '26px',
    borderRadius: radius.sm,
    borderWidth: 0,
    backgroundColor: { default: 'transparent', ':hover': colors.elevated },
    color: { default: colors.inkTertiary, ':hover': colors.ink },
    cursor: 'pointer',
    transitionProperty: 'color, background-color',
    transitionDuration: motion.fast,
    outline: { default: 'none', ':focus-visible': `2px solid ${colors.ink}` },
    outlineOffset: '1px',
  },
  buttonDone: { color: colors.success },
});

export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      // A page served over http:// or an older browser has no clipboard API.
      // The command is selectable text either way; failing silently here is
      // better than an error for something the reader can still do by hand.
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div {...stylex.props(styles.row)}>
      <span {...stylex.props(styles.text, styles.prompt)} aria-hidden>
        $
      </span>
      <code {...stylex.props(styles.text)}>{command}</code>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={copied ? 'Copied' : `Copy: ${command}`}
        {...stylex.props(styles.button, copied && styles.buttonDone)}
      >
        {copied ? <Check size={14} strokeWidth={2} aria-hidden /> : <Copy size={14} strokeWidth={1.75} aria-hidden />}
      </button>
    </div>
  );
}
