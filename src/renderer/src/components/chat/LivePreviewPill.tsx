import { memo } from 'react';
import { SplitSquareHorizontal } from 'lucide-react';
import { useLayout } from '@/stores/layout';

// Composer toolbar toggle. When on, each completed file write retargets the
// single live diff tab to the latest changed file (HEAD vs working tree).
function LivePreviewPillInner() {
  const livePreview = useLayout((s) => s.livePreview);
  const toggle = useLayout((s) => s.toggleLivePreview);

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={livePreview}
      title={
        livePreview
          ? 'Live preview on — writes open a side-by-side diff of the latest file'
          : 'Live preview off — turn on to auto-open diffs as code is written'
      }
      className={['vlm-perm-pill vlm-live-pill app-region-no-drag', livePreview ? 'is-active' : ''].join(' ')}
    >
      <SplitSquareHorizontal className="h-3 w-3 shrink-0" strokeWidth={2} />
      <span>Preview</span>
      <span aria-hidden className={['vlm-live-dot', livePreview ? 'is-on' : ''].join(' ')} />
    </button>
  );
}

// No props + only the layout store — memoise so composer keystrokes skip it.
export const LivePreviewPill = memo(LivePreviewPillInner);
