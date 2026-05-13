/**
 * ChatSharePlaceholder — stub rendered when a vellum://chat/share/{id} deep
 * link is opened. Proves the routing works; the real sharing pipeline is a
 * future milestone. Clears the hash when the user clicks "Back to Vellum".
 */
export function ChatSharePlaceholder({ shareId }: { shareId: string }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-bg-base">
      <div className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-border-faint bg-bg-elevated p-8">
        <div className="font-display text-[15px] font-semibold tracking-[-0.01em] text-text-primary">
          Loading shared chat
        </div>
        <div className="font-mono text-[11px] text-text-tertiary tracking-[0.06em]">
          {shareId}
        </div>
        <p className="text-[12px] leading-relaxed text-text-secondary">
          Chat sharing is coming soon. The link you opened references chat{' '}
          <span className="font-mono text-text-primary">{shareId}</span>.
        </p>
        <button
          type="button"
          className="mt-2 self-start rounded-md border border-border-faint px-4 py-1.5 text-[12px] text-text-secondary transition-colors hover:bg-bg-base hover:text-text-primary"
          onClick={() => { window.location.hash = ''; }}
        >
          Back to Vellum
        </button>
      </div>
    </div>
  );
}
