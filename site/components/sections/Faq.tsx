import { Plus } from 'lucide-react';
import s from '../../styles/components/faq.module.scss';
import { Section, Eyebrow, Heading } from '../ui/primitives';
import { FAQ } from '../../content/sections';

export function Faq() {
  return (
    <Section id="faq">
      {/* Head and questions side by side. Stacked, the list took the prose
          measure and ended at 720 of the shell's 1120, leaving a third of the
          section empty beside every row. */}
      <div className={s.layout}>
        <div>
          <Eyebrow>{FAQ.eyebrow}</Eyebrow>
          <Heading>{FAQ.title}</Heading>
        </div>

        <div className={s.list}>
          {FAQ.items.map((item) => (
            <details key={item.q} className={s.item}>
              <summary className={s.summary}>
                {item.q}
                {/* One icon, rotated 45° when the row opens, so the plus becomes
                    a close mark. Two icons swapped on `[open]` would be two
                    things to keep in sync for the same gesture. */}
                <Plus size={16} strokeWidth={1.5} aria-hidden className={s.marker} />
              </summary>
              <p className={s.answer}>{item.a}</p>
            </details>
          ))}
        </div>
      </div>
    </Section>
  );
}
