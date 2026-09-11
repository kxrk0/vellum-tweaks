import * as stylex from '@stylexjs/stylex';
// lucide 1.x dropped brand marks. Reaching for a second icon source to get
// one glyph back would break the one-system rule for no gain; Archive says what
// the link is for.
import { Download as DownloadIcon, Archive } from 'lucide-react';
import { colors, fonts, layout, space } from '../../styles/tokens.stylex';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { ButtonLink } from '../ui/Button';
import { CopyCommand } from '../ui/CopyCommand';
import { DOWNLOAD } from '../../content/sections';
import type { ReleaseInfo } from '../../lib/release';

const ARCHIVE_URL = 'https://github.com/kxrk0/vellum-code-releases/releases';

const styles = stylex.create({
  head: { marginBottom: space.xl },
  cta: { display: 'flex', flexWrap: 'wrap', gap: space.md, marginBottom: space.lg },

  meta: {
    fontFamily: fonts.mono,
    fontSize: '11.5px',
    color: colors.inkTertiary,
    marginBottom: space.xl,
  },
  /** The feed could not be read. Say which number is being shown, and why. */
  metaStale: { color: colors.warning },

  cliBlock: { maxWidth: layout.prose, display: 'flex', flexDirection: 'column', gap: space.sm },
  cliLabel: {
    fontFamily: fonts.mono,
    fontSize: '10.5px',
    letterSpacing: '0.18em',
    textTransform: 'uppercase',
    color: colors.inkTertiary,
  },
});

export function Download({ release }: { release: ReleaseInfo }) {
  return (
    <Section id="download">
      <div {...stylex.props(styles.head)}>
        <Eyebrow>{DOWNLOAD.eyebrow}</Eyebrow>
        <Heading>{DOWNLOAD.title}</Heading>
        <Lede>{DOWNLOAD.lede}</Lede>
      </div>

      <div {...stylex.props(styles.cta)}>
        {/* The feed's own URL when it answered; the archive when it did not.
            A download button that 404s is worse than one that goes somewhere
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

      <p {...stylex.props(styles.meta, !release.live && styles.metaStale)}>
        {release.live
          ? `v${release.version} · Windows x64 · macOS and Linux build from source`
          : `Showing v${release.version} — the update feed could not be reached, so this may not be the newest.`}
      </p>

      <div {...stylex.props(styles.cliBlock)}>
        <span {...stylex.props(styles.cliLabel)}>Or the CLI, same engine</span>
        <CopyCommand command="npm i -g vellum-code" />
        <CopyCommand command="vellum init && vellum" />
      </div>
    </Section>
  );
}
