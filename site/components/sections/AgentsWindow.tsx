import {
  Folder,
  GitBranch,
  Plus,
  Search,
  ScanSearch,
  Globe,
  SquareTerminal,
  ChevronsLeft,
  ChevronDown,
  Check,
  CornerDownLeft,
  Undo2,
  Archive,
  Zap,
  ChevronRight,
  MoreHorizontal,
  Settings,
  PanelLeft,
  PanelRight,
  Minus,
  Square,
  X,
  FilePlus2,
  RotateCw,
} from 'lucide-react';
import s from '../../styles/components/agents-window.module.scss';
import { cx } from '../../lib/cx';
import { Section, Eyebrow, Heading, Lede } from '../ui/primitives';
import { WINDOW } from '../../content/sections';

const { turn, plan, rail } = WINDOW;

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
          <span className={s.mark}>V</span>
          <span className={s.wordmark}>
            Vellum <span className={s.quiet}>Code</span>
          </span>
          <span className={s.menubar}>
            <MoreHorizontal size={11} strokeWidth={2} />
          </span>

          <span className={s.crumbs}>
            <span className={s.crumbText}>
              {WINDOW.repo}
              <span className={s.crumbSep}>›</span>
              {WINDOW.chat}
            </span>
            <span className={s.liveDot} />
          </span>

          <span className={s.topRight}>
            <span className={cx(s.panelToggle, s.panelOn)}>
              <PanelLeft size={11} strokeWidth={1.75} />
            </span>
            <span className={s.panelToggle}>
              <PanelRight size={11} strokeWidth={1.75} />
            </span>
            <span className={s.winSep} />
            <span className={s.winCtl}>
              <Minus size={10} strokeWidth={1.75} />
            </span>
            <span className={s.winCtl}>
              <Square size={9} strokeWidth={1.75} />
            </span>
            <span className={s.winCtl}>
              <X size={10} strokeWidth={1.75} />
            </span>
          </span>

          {/* A 1px light travels under the bar while a turn is running. */}
          <span className={s.busyLine} />
        </div>

        <div className={s.body}>
          <aside className={s.sidebar}>
            <div className={s.sideAction}>
              <Plus size={12} strokeWidth={1.75} />
              New Agent
              <span className={s.kbd}>^N</span>
            </div>
            <div className={s.sideAction}>
              <Search size={12} strokeWidth={1.75} />
              Search
              <span className={s.kbd}>^⇧F</span>
            </div>

            <div className={s.sideHead}>
              <ChevronDown size={10} strokeWidth={2} className={s.caret} />
              <span className={s.sideHeadLabel}>Repositories</span>
              <span className={s.sideCount}>{WINDOW.counts.repositories}</span>
              <Plus size={10} strokeWidth={2} className={s.sideAdd} />
            </div>
            {WINDOW.projects.map((project) => (
              <div key={project.name} className={cx(s.projectRow, project.active && s.rowActive)}>
                <Folder size={12} strokeWidth={1.75} className={s.rowIcon} />
                <span className={s.rowName}>{project.name}</span>
                <span className={s.rowBranch}>{project.branch}</span>
              </div>
            ))}

            <div className={s.sideHead}>
              <ChevronDown size={10} strokeWidth={2} className={s.caret} />
              <span className={s.sideHeadLabel}>Tasks</span>
              <span className={s.sideCount}>{WINDOW.counts.tasks}</span>
            </div>
            {WINDOW.tasks.map((task) => (
              <div key={task.title} className={s.projectRow}>
                <Zap size={12} strokeWidth={1.75} className={s.rowIcon} />
                <span className={s.rowName}>{task.title}</span>
                <span className={s.runningDot} />
              </div>
            ))}

            <div className={s.sideHead}>
              <ChevronDown size={10} strokeWidth={2} className={s.caret} />
              <span className={s.sideHeadLabel}>Chats</span>
              <span className={s.sideCount}>{WINDOW.counts.chats}</span>
            </div>
            {WINDOW.chats.map((chat) => (
              <div key={chat.title} className={cx(s.chatRow, chat.running && s.rowActive)}>
                <span className={s.rowName}>{chat.title}</span>
                {chat.running && <span className={s.runningDot} />}
                <span className={s.age}>{chat.age}</span>
              </div>
            ))}

            <div className={s.sideHead}>
              <ChevronRight size={10} strokeWidth={2} className={s.caret} />
              <span className={s.sideHeadLabel}>Archived</span>
              <span className={s.sideCount}>{WINDOW.archivedCount}</span>
            </div>

            {/* The app names itself and the folder it is bound to, with the
                settings gear beside them. */}
            <div className={s.account}>
              <span className={s.accountMark}>V</span>
              <span className={s.accountText}>
                <span className={s.accountName}>{WINDOW.account.name}</span>
                <span className={s.accountFolder}>{WINDOW.account.folder}</span>
              </span>
              <Settings size={12} strokeWidth={1.75} className={s.rowIcon} />
            </div>
          </aside>

          <main className={s.center}>
            <div className={s.transcript}>
              <div className={s.turnHeader}>
                <ChevronDown size={11} strokeWidth={2} />
                {turn.header}
              </div>

              <p className={s.ask}>{turn.ask}</p>

              {/* One sentence, its steps folded under it. */}
              <div className={s.run}>
                <span className={s.runHead}>{turn.run}</span>
                {turn.steps.map((step) => (
                  <span key={step.label} className={s.step}>
                    <span className={s.stepDot} />
                    {step.thought && (
                      <span className={s.thought}>
                        <RotateCw size={8} strokeWidth={2} />
                        {step.thought}
                      </span>
                    )}
                    <span className={s.stepLabel}>{step.label}</span>
                    {step.repeat && (
                      <span className={cx(s.repeat, step.failed && s.repeatDanger)}>×{step.repeat}</span>
                    )}
                    {step.meta && (
                      <span className={cx(s.stepMeta, step.failed && s.stepFailed)}>{step.meta}</span>
                    )}
                  </span>
                ))}
              </div>

              <p className={s.narration}>{turn.narration}</p>

              {/* The live-writing view: the file grows inside the card. */}
              <div className={s.toolCard}>
                <div className={s.toolHead}>
                  <FilePlus2 size={11} strokeWidth={1.75} className={s.rowIcon} />
                  <span className={s.toolName}>{turn.write.tool}</span>
                  <span className={s.toolPath}>{turn.write.path}</span>
                  <span className={s.toolStat}>{turn.write.stat}</span>
                </div>
                {turn.write.lines.map((line) => (
                  <div key={line.n} className={cx(s.codeLine, line.added && s.codeAdded)}>
                    <span className={s.gutter}>{line.n}</span>
                    <span className={s.code}>{line.text}</span>
                    {line.added && <span className={s.caret} />}
                  </div>
                ))}
              </div>

              <p className={s.answer}>{turn.answer}</p>

              <div className={s.filesCard}>
                <Undo2 size={12} strokeWidth={1.75} className={s.rowIcon} />
                <span className={s.rowName}>{turn.files.summary}</span>
                <span className={s.diffStat}>
                  <span className={s.plus}>{turn.files.added}</span>
                  <span className={s.minus}>{turn.files.removed}</span>
                </span>
              </div>
            </div>

            <div className={s.composerDock}>
              <div className={s.plan}>
                <span className={s.planProgress}>{plan.progress}</span>
                {plan.steps.map((step) => (
                  <span key={step.label} className={cx(s.planStep, step.done && s.planDone)}>
                    {step.done ? <Check size={10} strokeWidth={2.5} /> : <span className={s.planPending} />}
                    {step.label}
                  </span>
                ))}
              </div>

              <div className={s.composer}>
                <span className={s.placeholder}>{WINDOW.composer.placeholder}</span>
                <div className={s.composerRow}>
                  <span className={s.composerPlus}>
                    <Plus size={12} strokeWidth={2} />
                  </span>
                  <span className={s.modePill}>
                    {WINDOW.composer.mode}
                    <ChevronDown size={10} strokeWidth={2} />
                  </span>
                  <span className={s.composerSpacer} />
                  <span className={s.modelPill}>
                    {WINDOW.composer.model}
                    <ChevronDown size={10} strokeWidth={2} />
                  </span>
                  <span className={s.send}>
                    <CornerDownLeft size={11} strokeWidth={2} />
                  </span>
                </div>
              </div>

              <p className={s.tipline}>{WINDOW.tip}</p>

              <div className={s.statusLine}>
                <span className={s.contextChip}>
                  <GitBranch size={10} strokeWidth={1.75} />
                  {WINDOW.branch}
                </span>
                <span className={s.contextSep} />
                <span className={s.contextChip}>Local</span>
                <span className={s.statusSpacer} />
                {WINDOW.status.map((chip) => (
                  <span
                    key={chip.label}
                    className={cx(
                      s.statusChip,
                      chip.tone === 'warn' && s.statusWarn,
                      chip.tone === 'danger' && s.statusDanger,
                    )}
                  >
                    {chip.label}
                  </span>
                ))}
              </div>
            </div>
          </main>

          <aside className={s.rail}>
            <span className={s.railIcon}>
              <ScanSearch size={13} strokeWidth={1.75} />
            </span>
            {/* The active tab wears its label; the rest are icons with a
                hover pill the mock cannot show standing still. */}
            <span className={cx(s.railIcon, s.railActive)}>
              <GitBranch size={13} strokeWidth={1.75} />
              <span className={s.railBadge}>{rail.uncommitted}</span>
            </span>
            <span className={s.railIcon}>
              <Globe size={13} strokeWidth={1.75} />
              <span className={s.railDot} />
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
