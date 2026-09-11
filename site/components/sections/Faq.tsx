import { Plus } from 'lucide-react';
import s from '../../styles/components/faq.module.scss';
import { Section, Eyebrow, Heading } from '../ui/primitives';
import { FAQ } from '../../content/sections';

export function Faq() {
  return (
    <Section id="faq">
      <div className={s.head}>
        <Eyebrow>{FAQ.eyebrow}</Eyebrow>
        <Heading>{FAQ.title}</Heading>
      </div>

      <div className={s.list}>
        {FAQ.items.map((item) => (
          <details key={item.q} className={s.item}>
            <summary className={s.summary}>
              {item.q}
              {/* One icon, rotated 45° when the row opens, so the plus becomes a
                  close mark. Two icons swapped on `[open]` would be two things
                  to keep in sync for the same gesture. */}
              <Plus size={16} strokeWidth={1.5} aria-hidden className={s.marker} />
            </summary>
            <p className={s.answer}>{item.a}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}
