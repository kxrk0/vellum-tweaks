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
              <span className={s.chevron} aria-hidden />
            </summary>
            <p className={s.answer}>{item.a}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}
