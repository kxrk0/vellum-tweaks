/**
 * HubLayout — top-level shell for Hub mode (Phase 46).
 *
 * Three-row flex column:
 *   ┌─────────────────────────────────────────────┐
 *   │ HubTopBar (36px, drag region)               │
 *   ├────────────┬────────────────────────────────┤
 *   │ HubSidebar │ HubCenter (flex-1)             │
 *   │  (260px)   │                                │
 *   └────────────┴────────────────────────────────┘
 *
 * All overlays from the IDE layout (diffs, tool approval, etc.) are still
 * rendered here because they are triggered by agent events that fire
 * regardless of which layout is active.
 */

import { useEffect } from 'react';
import { useProjects } from '@/stores/projects';
import { HubTopBar } from './HubTopBar';
import { HubSidebar } from './HubSidebar';
import { HubCenter } from './HubCenter';
import { HubRightRail } from './HubRightRail';
import { PreviewWatcher } from './PreviewWatcher';
import { RailBrowserListener } from '../listeners/RailBrowserListener';
import { DiagnosticsListener } from '../listeners/DiagnosticsListener';
import { LastSessionListener } from '../listeners/LastSessionListener';
import { WorkspaceSignalsListener } from '../listeners/WorkspaceSignalsListener';
import { useLayout } from '@/stores/layout';

interface Props {
  /** Overlay elements forwarded from App.tsx (diffs, tool approval, etc.). */
  overlays: React.ReactNode;
}

export function HubLayout({ overlays }: Props) {
  const bootstrapProjects = useProjects((s) => s.bootstrap);
  const sidebarOpen = useLayout((s) => s.sidebarOpen);

  // Bootstrap the project list on mount. We deliberately do NOT auto-resume
  // the last chat: the app opens on the fresh welcome screen ("What should we
  // get done?"), and the user re-enters past work by picking a project + chat
  // session from the sidebar. A fresh launch should feel like a clean start,
  // not a mid-conversation drop-in.
  useEffect(() => {
    const unsub = bootstrapProjects();
    return unsub;
  }, [bootstrapProjects]);

  return (
    <div className="vlm-hub-root">
      <HubTopBar />
      <div className="vlm-hub-body">
        {sidebarOpen && <HubSidebar />}
        <HubCenter />
        <HubRightRail />
      </div>
      <PreviewWatcher />
      {/* Keeps Inspect on the newest step while live preview is on. */}
      {/* The agent's hands on the rail's Browser tab. */}
      <RailBrowserListener />
      {/* Answers `@problems` from the open editor models. */}
      <DiagnosticsListener />
      {/* Reopens the conversation the user quit in. */}
      <LastSessionListener />
      {/* CLAUDE.md reloads and DNA rescans, said out loud. */}
      <WorkspaceSignalsListener />
      {overlays}
    </div>
  );
}
