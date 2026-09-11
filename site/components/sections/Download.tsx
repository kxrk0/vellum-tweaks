// lucide 1.x dropped brand marks. Reaching for a second icon source to get one
// glyph back would break the one-system rule for no gain; Archive says what the
// link is for.
import { Download as DownloadIcon, Archive } from 'lucide-react';
import s from '../../styles/components/download.module.scss';
import { cx } from '../../lib/cx';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { ButtonLink } from '../ui/Button';
import { CopyCommand } from '../ui/CopyCommand';
import { DOWNLOAD } from '../../content/sections';
import type { ReleaseInfo } from '../../lib/release';

const ARCHIVE_URL = 'https://github.com/kxrk0/vellum-code-releases/releases';

export function Download({ release }: { release: ReleaseInfo }) {
  return (
    <Section id="download">
      <div className={s.head}>
        <Eyebrow>{DOWNLOAD.eyebrow}</Eyebrow>
        <Heading>{DOWNLOAD.title}</Heading>
        <Lede>{DOWNLOAD.lede}</Lede>
      </div>

      <div className={s.cta}>
        {/* The feed's own URL when it answered; the archive when it did not. A
            download button that 404s is worse than one that goes somewhere
            slightly less direct. */}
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
          ? `v${release.version} · Windows x64 · macOS and Linux build from source`
          : `Showing v${release.version} — the update feed could not be reached, so this may not be the newest.`}
      </p>

      <div className={s.cliBlock}>
        <span className={s.cliLabel}>Or the CLI, same engine</span>
        <CopyCommand command="npm i -g vellum-code" />
        <CopyCommand command="vellum init && vellum" />
      </div>
    </Section>
  );
}
