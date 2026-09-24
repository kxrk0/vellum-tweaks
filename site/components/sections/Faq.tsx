import { Plus } from 'lucide-react';
import s from '../../styles/components/faq.module.scss';
import { Leaf } from '../leaf/Leaf';
import { FAQ } from '../../content/sections';

export function Faq() {
  return (
    <Leaf id="faq" folio="vi" title={FAQ.title} gloss="Asked often enough to be worth ruling a page for.">
      <div className={s.list}>
        {FAQ.items.map((item) => (
          <details key={item.q} className={s.item}>
            <summary className={s.summary}>
              {item.q}
              {/* One icon, rotated 45° when the row opens, so the plus becomes
                  a close mark. */}
              <Plus size={16} strokeWidth={1.5} aria-hidden className={s.marker} />
            </summary>
            <p className={s.answer}>{item.a}</p>
          </details>
        ))}
      </div>
    </Leaf>
  );
}
