// lucide 1.x dropped brand marks. Reaching for a second icon source to get one
// glyph back would break the one-system rule for no gain; Archive says what the
// link is for.
import { Download as DownloadIcon, Archive } from 'lucide-react';
import s from '../../styles/components/download.module.scss';
import { cx } from '../../lib/cx';
import { Section } from '../ui/primitives';
import { ButtonLink } from '../ui/Button';
import { CopyCommand } from '../ui/CopyCommand';
import { InView } from '../motion/InView';
import { MarkAsterism } from './MarkAsterism';
import { DOWNLOAD } from '../../content/sections';
import type { ReleaseInfo } from '../../lib/release';

const ARCHIVE_URL = 'https://github.com/kxrk0/vellum-code-releases/releases';

/**
 * The colophon: where the book says how to get a copy.
 *
 * The one page that drops the margin and the ruling — a colophon is centred,
 * under the printer's device, and that break is what makes it read as the end
 * rather than as one more leaf. The device is the app's own V, the mark it
 * wears in its title bar and on the installer, set as the atlas's last figure:
 * six stars (MarkAsterism).
 */
export function Download({ release }: { release: ReleaseInfo }) {
  return (
    <Section id="download">
      <MarkAsterism />

      <div className={s.finale}>
        <span className={s.here}>Here it begins</span>
        <h2 className={s.title}>{DOWNLOAD.title}</h2>
        <p className={s.lede}>{DOWNLOAD.lede}</p>

        {/* The feed's own URL when it answered; the archive when it did not.
            A download button that 404s is worse than one that goes somewhere
            slightly less direct. */}
        <div className={s.cta}>
          <ButtonLink href={release.downloadUrl ?? ARCHIVE_URL} external={!release.downloadUrl}>
            <DownloadIcon size={15} strokeWidth={1.75} aria-hidden />
            Download for Windows
          </ButtonLink>
          <ButtonLink href={ARCHIVE_URL} weight="quiet" external>
            <Archive size={15} strokeWidth={1.75} aria-hidden />
            All releases
          </ButtonLink>
        </div>

        <p className={cx(s.meta, !release.live && s.stale)}>
          {release.live
            ? `v${release.version}, Windows x64`
            : `Showing v${release.version}: the update feed could not be reached, so this may not be the newest.`}
        </p>

        <InView className={s.terminal}>
          <div className={s.termBar} aria-hidden>
            <span className={s.termDot} />
            <span className={s.termDot} />
            <span className={s.termDot} />
            <span className={s.termTitle}>Or the CLI, same engine</span>
          </div>
          <div className={s.termBody}>
            <CopyCommand command="npm i -g vellum-code" />
            <CopyCommand command="vellum init && vellum" />
            <span className={s.caretLine} aria-hidden>
              <span className={s.prompt}>$</span>
              <span className={s.caret} />
            </span>
          </div>
        </InView>
      </div>
    </Section>
  );
}
