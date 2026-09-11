import {
  Folder,
  GitBranch,
  Plus,
  Search,
  ScanSearch,
  Globe,
  SquareTerminal,
  ChevronsLeft,
  Check,
  CornerDownLeft,
  Undo2,
} from 'lucide-react';
import s from '../../styles/components/agents-window.module.scss';
import { cx } from '../../lib/cx';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { WINDOW } from '../../content/sections';

/**
 * The app's own window, rebuilt in markup rather than pasted in as a
 * screenshot.
 *
 * A screenshot is a picture of one moment on one machine: it ships at one
 * pixel density, it cannot follow the site's theme, its text is invisible to a
 * reader who needs the text, and it goes stale the week the UI moves. This is
 * the same layout in the same tokens, so it looks right on any display, turns
 * with the theme switch, and costs no image bytes at all.
 *
 * It is decorative as a whole — the section's heading and lede carry the
 * meaning — so the frame is `aria-hidden` and nothing in it is focusable.
 */
export function AgentsWindow() {
  return (
    <Section id="window">
      <div className={s.head}>
        <Eyebrow>{WINDOW.eyebrow}</Eyebrow>
        <Heading>{WINDOW.title}</Heading>
        <Lede>{WINDOW.lede}</Lede>
      </div>

      <div className={s.frame} aria-hidden>
        <div className={s.topbar}>
          <span className={s.mark} />
          <span className={s.wordmark}>
            Vellum <span className={s.quiet}>Code</span>
          </span>
          <span className={s.crumbs}>
            <span className={s.crumbText}>
              {WINDOW.repo}
              <span className={s.crumbSep}>›</span>
              {WINDOW.chat}
            </span>
            <span className={s.liveDot} />
          </span>
        </div>

        <div className={s.body}>
          <aside className={s.sidebar}>
            <div className={s.sideAction}>
              <Plus size={12} strokeWidth={1.75} />
              New chat
              <span className={s.kbd}>^N</span>
            </div>
            <div className={s.sideAction}>
              <Search size={12} strokeWidth={1.75} />
              Search
            </div>

            <div className={s.sideHead}>Repositories</div>
            {WINDOW.projects.map((project) => (
              <div key={project.name} className={cx(s.projectRow, project.active && s.rowActive)}>
                <Folder size={12} strokeWidth={1.75} className={s.rowIcon} />
                <span className={s.rowName}>{project.name}</span>
                <span className={s.rowBranch}>{project.branch}</span>
              </div>
            ))}

            <div className={s.sideHead}>Chats</div>
            {WINDOW.chats.map((chat) => (
              <div key={chat.title} className={cx(s.chatRow, chat.running && s.rowActive)}>
                <span className={s.rowName}>{chat.title}</span>
                {chat.running && <span className={s.runningDot} />}
                <span className={s.age}>{chat.age}</span>
              </div>
            ))}
          </aside>

          <main className={s.center}>
            <div className={s.transcript}>
              <p className={s.ask}>{WINDOW.ask}</p>

              {/* The run: one sentence, its steps folded under it. */}
              <div className={s.run}>
                <span className={s.runHead}>{WINDOW.run}</span>
                {WINDOW.steps.map((step) => (
                  <span key={step.label} className={s.step}>
                    <span className={s.stepDot} />
                    <span className={s.stepLabel}>{step.label}</span>
                    {step.meta && (
                      <span className={cx(s.stepMeta, step.failed && s.stepFailed)}>{step.meta}</span>
                    )}
                  </span>
                ))}
              </div>

              <p className={s.answer}>{WINDOW.answer}</p>

              <div className={s.filesCard}>
                <Undo2 size={12} strokeWidth={1.75} className={s.rowIcon} />
                <span className={s.rowName}>{WINDOW.files.summary}</span>
                <span className={s.diffStat}>
                  <span className={s.plus}>+94</span>
                  <span className={s.minus}>−0</span>
                </span>
              </div>
            </div>

            <div className={s.composerDock}>
              <div className={s.plan}>
                <span className={s.planProgress}>{WINDOW.plan.progress}</span>
                {WINDOW.plan.steps.map((step) => (
                  <span key={step.label} className={cx(s.planStep, step.done && s.planDone)}>
                    {step.done ? <Check size={10} strokeWidth={2.5} /> : <span className={s.planPending} />}
                    {step.label}
                  </span>
                ))}
              </div>

              <div className={s.composer}>
                <span className={s.placeholder}>{WINDOW.composer}</span>
                <CornerDownLeft size={12} strokeWidth={1.75} className={s.send} />
              </div>

              <div className={s.contextBar}>
                <GitBranch size={11} strokeWidth={1.75} />
                {WINDOW.branch}
                <span className={s.contextSep} />
                Local
              </div>
            </div>
          </main>

          <aside className={s.rail}>
            <span className={s.railIcon}>
              <ScanSearch size={13} strokeWidth={1.75} />
            </span>
            <span className={s.railIcon}>
              <GitBranch size={13} strokeWidth={1.75} />
              <span className={s.railBadge}>5</span>
            </span>
            <span className={s.railIcon}>
              <Globe size={13} strokeWidth={1.75} />
            </span>
            <span className={s.railIcon}>
              <SquareTerminal size={13} strokeWidth={1.75} />
            </span>
            <span className={s.railRule} />
            <span className={s.railIcon}>
              <ChevronsLeft size={13} strokeWidth={1.75} />
            </span>
          </aside>
        </div>
      </div>
    </Section>
  );
}
