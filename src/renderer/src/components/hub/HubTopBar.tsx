/**
 * HubTopBar — frameless 36px drag strip.
 *
 * Deliberately near-empty (Codex/ChatGPT desktop register): a faint brand
 * wordmark on the left for identity, the full bar acting as the window drag
 * region, and the platform window controls on the right. No status chips,
 * no palette/shortcut buttons — those live in the command palette and
 * settings so the shell stays calm.
 */

import { WindowControls } from '../WindowControls';
import { BrandMark } from '../BrandMark';

export function HubTopBar() {
  return (
    <header className="vlm-hub-topbar app-region-drag" data-tour="commands">
      <div className="flex select-none items-center gap-2 pl-2.5">
        <BrandMark size={17} />
        <span className="flex items-baseline gap-1 leading-none">
          <span className="text-[12px] font-semibold tracking-[0.01em] text-[var(--text-secondary)]">
            Vellum
          </span>
          <span className="text-[12px] font-medium tracking-[0.01em] text-[var(--text-muted)]">
            Code
          </span>
        </span>
      </div>

      {/* Drag region fills the gap */}
      <div className="flex-1" />

      <div className="app-region-no-drag">
        <WindowControls />
      </div>
    </header>
  );
}
