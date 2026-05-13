/**
 * MarketplaceBrowser — Phase 29B (Worker B).
 * Placeholder for the remote marketplace browse/install surface.
 */
export function MarketplaceBrowser() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
      <p className="text-[13px] font-medium text-text-primary">Plugin Marketplace</p>
      <p className="max-w-xs text-[12px] leading-relaxed text-text-muted">
        Browse and install community plugins directly from the Vellum registry.
        Coming soon — use{' '}
        <strong className="text-text-secondary">Plugins</strong> to install from a
        local folder in the meantime.
      </p>
    </div>
  );
}
