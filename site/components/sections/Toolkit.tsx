import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { CopyCommand } from '../ui/CopyCommand';
import { TOOLKIT } from '../../content/sections';
import s from '../../styles/components/toolkit.module.scss';

/**
 * The half of the product the window does not show.
 *
 * The page described the desktop app and stopped, while the CLI, the provider
 * list and the `.vellum` directory are what a developer asks about before
 * installing anything: can I run it headless, whose key does it use, and what
 * does it put in my repository.
 *
 * Laid out as one wide block and two columns rather than three equal cards,
 * because the three are not equal: the CLI is a second product, and the other
 * two are facts about the first.
 */
export function Toolkit() {
  return (
    <Section id="toolkit">
      <div className={s.head}>
        <Eyebrow>{TOOLKIT.eyebrow}</Eyebrow>
        <Heading>{TOOLKIT.title}</Heading>
        <Lede>{TOOLKIT.lede}</Lede>
      </div>

      <article className={s.cli}>
        <div className={s.cliIntro}>
          <h3 className={s.title}>{TOOLKIT.cli.title}</h3>
          <p className={s.body}>{TOOLKIT.cli.body}</p>
          <CopyCommand command={TOOLKIT.cli.install} />
        </div>

        <dl className={s.commands}>
          {TOOLKIT.cli.commands.map((c) => (
            <div key={c.command} className={s.command}>
              <dt className={s.commandName}>{c.command}</dt>
              <dd className={s.commandBody}>{c.body}</dd>
            </div>
          ))}
        </dl>
      </article>

      <div className={s.pair}>
        <article className={s.panel}>
          <h3 className={s.title}>{TOOLKIT.providers.title}</h3>
          <p className={s.body}>{TOOLKIT.providers.body}</p>
          <ul className={s.providers}>
            {TOOLKIT.providers.names.map((name) => (
              <li key={name} className={s.provider}>
                {name}
              </li>
            ))}
          </ul>
          <p className={s.fine}>{TOOLKIT.providers.note}</p>
        </article>

        <article className={s.panel}>
          <h3 className={s.title}>{TOOLKIT.config.title}</h3>
          <p className={s.body}>{TOOLKIT.config.body}</p>
          <dl className={s.tree}>
            {TOOLKIT.config.tree.map((entry) => (
              <div key={entry.path} className={s.treeRow}>
                <dt className={s.treePath}>{entry.path}</dt>
                <dd className={s.treeBody}>{entry.body}</dd>
              </div>
            ))}
          </dl>
        </article>
      </div>
    </Section>
  );
}
