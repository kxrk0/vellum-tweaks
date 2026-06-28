import {
  FolderTree,
  Search,
  GitPullRequest,
  Globe,
  Map,
  ShieldAlert,
  Bot,
  Eye,
  Activity,
  Bug,
} from 'lucide-react';
import type { LeftPaneTab } from '@/stores/layout';

export interface SidebarTabDef {
  id: LeftPaneTab;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  shortcut?: string;
  /** Pinned by default — shows in the icon strip even before user customization. */
  defaultPinned: boolean;
}

export const SIDEBAR_TABS: SidebarTabDef[] = [
  { id: 'files',    label: 'Explorer',          icon: FolderTree,     shortcut: 'Ctrl+Shift+E', defaultPinned: true },
  { id: 'search',   label: 'Search',            icon: Search,         shortcut: 'Ctrl+Shift+F', defaultPinned: true },
  { id: 'outline',  label: 'Outline',           icon: Eye,            shortcut: 'Ctrl+Shift+O', defaultPinned: true },
  { id: 'agents',   label: 'Background Agents', icon: Bot,            defaultPinned: true },
  { id: 'map',      label: 'Codebase Map',      icon: Map,            defaultPinned: false },
  { id: 'pr',       label: 'Pull Requests',     icon: GitPullRequest, defaultPinned: false },
  { id: 'preview',  label: 'Preview',           icon: Globe,          defaultPinned: false },
  { id: 'security', label: 'Security Review',   icon: ShieldAlert,    defaultPinned: false },
  { id: 'pulse',    label: 'Pulse',             icon: Activity,       defaultPinned: false },
  { id: 'debug',    label: 'Debug',             icon: Bug,            shortcut: 'Ctrl+Shift+D', defaultPinned: false },
];
