import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  Activity,
  Gamepad2,
  Settings as SettingsIcon,
  Cpu,
  HardDrive,
  ShieldCheck,
  Wrench,
  Layers,
  PlayCircle,
  Network as NetworkIcon,
  UserCog,
  Radar,
  History as HistoryIcon
} from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';
import { cn } from '@renderer/lib/cn';
import { SidebarAccountChip } from './SidebarAccountChip';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const groups: NavGroup[] = [
  {
    title: 'Genel',
    items: [
      { to: '/', label: 'Panel', icon: Activity },
      { to: '/latency', label: 'Gecikme', icon: Radar },
      { to: '/profiles', label: 'Profiller', icon: UserCog },
      { to: '/history', label: 'Geçmiş', icon: HistoryIcon },
      { to: '/cleanup', label: 'Temizlik', icon: Wrench },
      { to: '/startup', label: 'Başlangıç', icon: PlayCircle }
    ]
  },
  {
    title: 'Optimizasyon',
    items: [
      { to: '/network', label: 'Ağ', icon: NetworkIcon },
      { to: '/gaming', label: 'Oyun', icon: Gamepad2 },
      { to: '/hardware', label: 'Donanım', icon: HardDrive },
      { to: '/system', label: 'Sistem', icon: Cpu },
      { to: '/privacy', label: 'Gizlilik', icon: ShieldCheck },
      { to: '/services', label: 'Servisler', icon: Layers }
    ]
  }
];

function navClasses(isActive: boolean): string {
  return cn(
    'vlm-nav-item group relative flex h-10 items-center gap-3 rounded-lg px-3 text-[14px] font-medium',
    'text-text-secondary hover:text-text-primary',
    // Hover: very soft mauve wash — distinct from the solid active state
    !isActive && 'hover:bg-[rgba(255, 255, 255, 0.08)]',
    // Active: solid surface with the gradient indicator strip on the left
    isActive && 'bg-bg-elevated text-text-primary'
  );
}

interface SidebarStats {
  appVersion: string;
}

export function Sidebar() {
  const [stats, setStats] = useState<SidebarStats | null>(null);

  useEffect(() => {
    let active = true;
    window.api.system
      .getInfo()
      .then((info) => {
        if (!active) return;
        setStats({ appVersion: info.appVersion });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  return (
    <aside
      className="relative flex h-full shrink-0 flex-col border-r border-border-subtle bg-bg-chrome"
      style={{ width: 272 }}
    >
      {/* Brand at top */}
      <div className="px-4 pb-3 pt-5">
        <div className="flex items-center gap-3">
          {/* Brand mark — matte charcoal slab + filled V; same lockup as
              the welcome screen, scaled down. */}
          <div
            className="relative h-9 w-9 shrink-0 rounded-xl"
            style={{
              background: 'linear-gradient(155deg, #1c1c1c 0%, #0d0d0d 100%)',
              boxShadow: [
                '0 6px 16px -8px rgba(0,0,0,0.55)',
                'inset 0 0 0 1px rgba(255,255,255,0.06)',
                'inset 0 1px 0 0 rgba(255,255,255,0.08)'
              ].join(', ')
            }}
          >
            <svg
              viewBox="0 0 32 32"
              className="absolute inset-0 m-auto h-5 w-5"
              fill="none"
              aria-hidden
            >
              <defs>
                <linearGradient id="sidebar-v-fill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="100%" stopColor="#c4c4c4" />
                </linearGradient>
              </defs>
              <path
                d="M4 5 L10 5 L16 19 L22 5 L28 5 L16 27 Z"
                fill="url(#sidebar-v-fill)"
              />
            </svg>
          </div>
          <div className="flex flex-col leading-tight">
            <div className="font-display text-[15px] font-semibold tracking-tight text-text-primary">
              Vellum
            </div>
            <div className="font-display text-[12px] font-medium tracking-tight text-text-tertiary">
              Tweaks {stats ? `v${stats.appVersion}` : ''}
            </div>
          </div>
        </div>
      </div>

      <div className="mx-4 mb-2 h-px bg-border-subtle" />

      <nav className="flex flex-1 flex-col gap-2 overflow-y-auto px-3 pb-3">
        {groups.map((group) => (
          <div key={group.title} className="mb-1 flex flex-col gap-0.5">
            <div className="px-3 pb-2 pt-3 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-text-muted">
              {group.title}
            </div>
            {group.items.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) => navClasses(isActive)}
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span
                        className="absolute left-0 top-1.5 h-7 w-[3px] rounded-r-full"
                        style={{
                          background: 'linear-gradient(180deg, #ffffff 0%, #d4d4d4 100%)',
                          boxShadow: '0 0 8px rgba(255, 255, 255, 0.32)'
                        }}
                      />
                    )}
                    <Icon
                      width={17}
                      height={17}
                      className={cn(
                        'shrink-0',
                        isActive
                          ? 'text-accent-soft'
                          : 'text-text-tertiary group-hover:text-text-secondary'
                      )}
                    />
                    <span className="truncate">{label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      {/* Footer block */}
      <div className="border-t border-border-subtle p-3">
        <NavLink to="/settings" className={({ isActive }) => navClasses(isActive)}>
          <SettingsIcon width={17} height={17} className="text-text-tertiary" />
          <span>Ayarlar</span>
        </NavLink>

        {/* Vellum identity — persistent, dropdown-accessible */}
        <div className="mt-3">
          <SidebarAccountChip />
        </div>
      </div>
    </aside>
  );
}
