import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Cpu,
  Heart,
  KeyRound,
  LayoutGrid,
  ListChecks,
  Menu,
  Settings,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import type { NavSection } from '../shared/types';
import type { ConnectionState } from '../lib/api';
import { AgenticWordmark } from './AgenticWordmark';

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', icon: LayoutGrid },
      { id: 'workforce', label: 'Workforce', icon: Users },
      { id: 'tasks', label: 'Tasks', icon: ListChecks },
    ],
  },
  {
    label: 'Configure',
    items: [
      { id: 'intelligence', label: 'Intelligence', icon: KeyRound },
      { id: 'models', label: 'Models', icon: Cpu },
    ],
  },
  {
    label: 'Monitor',
    items: [
      { id: 'usage', label: 'Usage', icon: BarChart3 },
      { id: 'activity', label: 'Activity', icon: Activity },
    ],
  },
  {
    label: 'System',
    items: [
      { id: 'cli', label: 'CLI', icon: Terminal },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

interface AppShellProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  connectionState: ConnectionState;
  /** Optional counts shown as small numbers beside a nav label (hidden when 0). */
  badges?: Partial<Record<NavSection, number>>;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeSection,
  onSelectSection,
  connectionState,
  badges = {},
  children,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const donateActive = activeSection === 'donate';

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = '';
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const go = (section: NavSection) => {
    onSelectSection(section);
    setMenuOpen(false);
    window.scrollTo({ top: 0 });
  };

  const donateButton = (
    <button
      type="button"
      onClick={() => go('donate')}
      aria-current={donateActive ? 'page' : undefined}
      className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border transition-colors whitespace-nowrap cursor-pointer ${
        donateActive
          ? 'bg-panel-hover border-border-strong text-ink-primary'
          : 'bg-accent border-accent text-white hover:bg-accent-pressed hover:border-accent-pressed'
      }`}
    >
      <Heart className="w-4 h-4 shrink-0" aria-hidden="true" />
      Donate
    </button>
  );

  return (
    <div className="min-h-screen gloss-canvas text-ink-primary">
      <header className="sticky top-0 z-40 topbar-glass border-b border-border-subtle">
        <div className="h-[72px] px-5 sm:px-8 lg:px-10 max-w-[1520px] mx-auto flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => go('overview')}
            aria-label="Agentic Systems, go to overview"
            className="shrink-0 cursor-pointer"
          >
            <AgenticWordmark size="sm" />
          </button>

          {/* Desktop navigation */}
          <nav aria-label="Primary navigation" className="hidden xl:flex items-stretch self-stretch flex-1 justify-center">
            {NAV_GROUPS.map((group, gi) => (
              <div key={group.label} className="flex items-stretch">
                {gi > 0 && <span aria-hidden="true" className="self-center w-px h-5 bg-border-strong mx-4" />}
                {group.items.map((item) => {
                  const active = activeSection === item.id;
                  const count = badges[item.id] ?? 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => go(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`relative px-3.5 flex items-center gap-2 text-sm transition-colors cursor-pointer ${
                        active ? 'text-ink-primary font-medium' : 'text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {item.label}
                      {count > 0 && (
                        <span className="font-mono text-[11px] tabular-nums text-accent-hover">{count}</span>
                      )}
                      {active && (
                        <span aria-hidden="true" className="absolute left-3.5 right-3.5 bottom-0 h-[2px] bg-accent rounded-t-full" />
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:block">{donateButton}</div>
            <button
              type="button"
              aria-label="Open navigation"
              onClick={() => setMenuOpen(true)}
              className="xl:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-border-strong text-ink-primary hover:bg-panel-hover cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
          </div>
        </div>

        {connectionState !== 'connected' && (
          <div role="status" className="border-t border-[#5A4218] bg-[#221A0E] px-5 sm:px-8 lg:px-10 py-2 text-center text-xs text-[#FCD34D]">
            {connectionState === 'reconnecting'
              ? 'Connection to the local runtime was lost. Reconnecting.'
              : 'Connecting to the local runtime.'}
          </div>
        )}
      </header>

      {/* Full-screen navigation sheet for narrower screens */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 xl:hidden bg-canvas overflow-y-auto" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="h-[72px] px-5 sm:px-8 flex items-center justify-between border-b border-border-subtle">
            <AgenticWordmark size="sm" />
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setMenuOpen(false)}
              className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-border-strong text-ink-primary hover:bg-panel-hover cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="px-5 sm:px-8 py-6 space-y-8 max-w-xl mx-auto">
            <div className="sm:hidden">{donateButton}</div>
            {NAV_GROUPS.map((group) => (
              <div key={group.label}>
                <div className="text-sm text-ink-muted mb-2">{group.label}</div>
                <div className="rounded-2xl border border-border-subtle bg-panel divide-y divide-border-subtle overflow-hidden">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeSection === item.id;
                    const count = badges[item.id] ?? 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => go(item.id)}
                        aria-current={active ? 'page' : undefined}
                        className={`w-full flex items-center gap-4 px-5 py-4 text-left text-base cursor-pointer ${
                          active ? 'text-ink-primary font-medium bg-panel-hover' : 'text-ink-secondary hover:bg-panel-hover'
                        }`}
                      >
                        <Icon className={`w-5 h-5 ${active ? 'text-accent-hover' : 'text-ink-muted'}`} />
                        <span className="flex-1">{item.label}</span>
                        {count > 0 && <span className="font-mono text-sm tabular-nums text-accent-hover">{count}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <main className="relative px-5 sm:px-8 lg:px-10 py-10 lg:py-14 max-w-[1520px] w-full mx-auto">{children}</main>
    </div>
  );
};
