/**
 * SettingsPanel — a group of settings that share a consequence.
 *
 * The window used to be one undifferentiated column: Language and Hardware
 * Acceleration were the same row with the same control, and every row carried
 * a two-line description that mostly restated its own label ("Auto-update —
 * Automatically download updates…"). Nothing guided the eye and the prose was
 * two lines of nothing.
 *
 * A panel takes that explanation up one level, where it belongs. The group
 * says what it affects and carries the caveat that applies to all of it; the
 * rows underneath can then be a label and a control, with a line of their own
 * only where the label genuinely is not enough.
 *
 * `note` is one sentence. If a panel needs two, it is two panels.
 */
export function SettingsPanel({
  title,
  note,
  aside,
  children,
}: {
  title: string;
  note?: string;
  /** A chip on the header row — a count, a status, a "changed" marker. */
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="vlm-settings-panel">
      <header className="vlm-settings-panel-head">
        <h3 className="vlm-settings-panel-title">{title}</h3>
        {aside}
      </header>
      {note && <p className="vlm-settings-panel-note">{note}</p>}
      <div className="vlm-settings-panel-rows">{children}</div>
    </section>
  );
}
