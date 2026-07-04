/**
 * HubTopBar — frameless 36px drag strip with a VS Code-style application menu.
 *
 * Left: faint brand wordmark for identity. Center-left: the MenuBar (File /
 * Edit / … / Help) integrated into the title bar like a classic desktop app.
 * Right: platform window controls. The bar is the window drag region except
 * the menu titles and controls (marked app-region-no-drag so they stay
 * clickable).
 */

import { WindowControls } from '../WindowControls';
import { BrandMark } from '../BrandMark';
import { MenuBar } from './MenuBar';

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

      <MenuBar />

      {/* Drag region fills the gap */}
      <div className="flex-1" />

      <div className="app-region-no-drag">
        <WindowControls />
      </div>
    </header>
  );
}
