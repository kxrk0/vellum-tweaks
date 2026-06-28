/**
 * HubTopBar — minimal 36px top bar for Hub mode.
 *
 * Left: brand cluster (V slab + wordmark), within the drag region.
 * Right: status chips + command/shortcut buttons + WindowControls.
 *
 * The drag region covers the full bar; the interactive buttons opt out
 * via app-region-no-drag (handled by the global CSS rule that matches
 * `button` descendants of `.app-region-drag`).
 */

import { Command, HelpCircle } from 'lucide-react';
import { WindowControls } from '../WindowControls';
import { BrandMark } from '../BrandMark';
import { DNAChip } from '../DNAChip';
import { IndexProgressChip } from '../IndexProgressChip';
import { HubTokenChip } from './HubTokenChip';
import { HubSpendChip } from './HubSpendChip';
import { ProviderHealthDot } from './ProviderHealthDot';

function openSettingsToDNA(): void {
  window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'dna' } }));
}

function openSettingsToIndex(): void {
  window.dispatchEvent(new CustomEvent('vlm:open-settings', { detail: { tab: 'index' } }));
}

function openCommandPalette(): void {
  window.dispatchEvent(new CustomEvent('vlm:open-palette'));
}

function openShortcuts(): void {
  window.dispatchEvent(new CustomEvent('vellum:show-shortcuts'));
}

export function HubTopBar() {
  return (
    <header className="vlm-hub-topbar app-region-drag">
      <div className="flex select-none items-center gap-2 pl-2.5">
        <BrandMark size={19} />
        <span className="flex items-baseline gap-1 leading-none">
          <span className="text-[12.5px] font-semibold tracking-[0.01em] text-[var(--text-primary)]">
            Vellum
          </span>
          <span className="text-[12.5px] font-medium tracking-[0.01em] text-[var(--text-tertiary)]">
            Code
          </span>
        </span>
      </div>

      {/* Spacer — fills the drag region */}
      <div className="flex-1" />

      <div className="flex items-center gap-1.5 app-region-no-drag">
        <ProviderHealthDot />
        <HubSpendChip />
        <HubTokenChip />
        <IndexProgressChip onOpenSettings={openSettingsToIndex} />
        <DNAChip onOpen={openSettingsToDNA} />
        <span className="mx-0.5 h-3.5 w-px bg-[var(--border-faint)]" aria-hidden />
        <button
          type="button"
          onClick={openCommandPalette}
          className="vlm-focus-ring flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          aria-label="Command palette"
          title="Command palette  ·  Ctrl+Shift+P"
        >
          <Command size={13} />
        </button>
        <button
          type="button"
          onClick={openShortcuts}
          className="vlm-focus-ring flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          aria-label="Keyboard shortcuts and commands"
          title="Shortcuts & commands  ·  Ctrl+/"
        >
          <HelpCircle size={13} />
        </button>
        <span className="mx-0.5 h-3.5 w-px bg-[var(--border-faint)]" aria-hidden />
        <WindowControls />
      </div>
    </header>
  );
}
