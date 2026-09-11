'use client';

import { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import s from '../../styles/components/copy-command.module.scss';
import { cx } from '../../lib/cx';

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
    <div className={s.row}>
      <span className={s.prompt} aria-hidden>
        $
      </span>
      <code className={s.text}>{command}</code>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={copied ? 'Copied' : `Copy: ${command}`}
        className={cx(s.button, copied && s.done)}
      >
        {copied ? <Check size={14} strokeWidth={2} aria-hidden /> : <Copy size={14} strokeWidth={1.75} aria-hidden />}
      </button>
    </div>
  );
}
