import s from '../../styles/components/dashboard.module.scss';

/**
 * A panel: a title, a sentence saying what it governs, and rows.
 *
 * The same shape as the app's settings panels, for the same reason — the
 * explanation belongs to the group, so a row can be a label and a control
 * instead of a label and a paragraph that restates it.
 */
export function Panel({
  title,
  note,
  aside,
  children,
}: {
  title: string;
  note?: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className={s.panel}>
      <header className={s.panelHead}>
        <h2 className={s.panelTitle}>{title}</h2>
        {aside}
      </header>
      {note && <p className={s.panelNote}>{note}</p>}
      <div className={s.panelBody}>{children}</div>
    </section>
  );
}

/** One labelled line with a control or a value on the right. */
export function Row({
  label,
  note,
  children,
}: {
  label: string;
  note?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={s.row}>
      <div className={s.rowText}>
        <span className={s.rowLabel}>{label}</span>
        {note && <span className={s.rowNote}>{note}</span>}
      </div>
      {children && <div className={s.rowControl}>{children}</div>}
    </div>
  );
}

export function PageTitle({ title, note }: { title: string; note: string }) {
  return (
    <header className={s.pageHead}>
      <h1 className={s.pageTitle}>{title}</h1>
      <p className={s.pageNote}>{note}</p>
    </header>
  );
}
