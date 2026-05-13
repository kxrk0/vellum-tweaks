import { useEffect, useState } from 'react';
import type { ProjectDNA } from '@shared/types';

interface Props {
  /** Called when the chip is clicked — should open Settings to the DNA tab. */
  onOpen: () => void;
}

/**
 * DNAChip — tiny header indicator that shows when a workspace DNA snapshot
 * is present. Shows a pulsing dot + "DNA" mono label. Rendered only when
 * DNA has been scanned (null state → chip is hidden entirely).
 */
export function DNAChip({ onOpen }: Props) {
  const [dna, setDna] = useState<ProjectDNA | null>(null);

  useEffect(() => {
    const api = window.api?.dna;
    if (!api) return;

    api.get().then((d) => setDna(d)).catch(() => { /* no DNA yet */ });

    const unsub = api.onChanged((d) => setDna(d));
    return unsub;
  }, []);

  if (!dna) return null;

  return (
    <button
      type="button"
      onClick={onOpen}
      title={`Project DNA · scanned ${new Date(dna.scannedAt).toLocaleDateString()}`}
      aria-label="Open DNA settings"
      className="vlm-dna-chip app-region-no-drag"
    >
      <span className="vlm-dna-chip-dot" aria-hidden />
      <span className="vlm-dna-chip-label">DNA</span>
    </button>
  );
}
