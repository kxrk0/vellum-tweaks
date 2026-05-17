/**
 * HubTopBar — minimal 36px top bar for Hub mode.
 *
 * Left: window drag region.
 * Right: DNAChip (visible once a workspace has been DNA-scanned) +
 *        WindowControls.
 *
 * The drag region covers the full bar; the interactive buttons opt out
 * via app-region-no-drag (handled by the global CSS rule that matches
 * `button` descendants of `.app-region-drag`).
 */

import { WindowControls } from '../WindowControls';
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

export function HubTopBar() {
  return (
    <header className="vlm-hub-topbar app-region-drag">
      {/* Spacer — fills the drag region */}
      <div className="flex-1" />

      <div className="flex items-center gap-1.5 app-region-no-drag">
        <ProviderHealthDot />
        <HubSpendChip />
        <HubTokenChip />
        <IndexProgressChip onOpenSettings={openSettingsToIndex} />
        <DNAChip onOpen={openSettingsToDNA} />
        <span className="mx-0.5 h-3.5 w-px bg-[var(--border-faint)]" aria-hidden />
        <WindowControls />
      </div>
    </header>
  );
}
