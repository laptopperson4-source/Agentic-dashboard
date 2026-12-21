import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  ChevronLeft,
  ChevronRight,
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

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'intelligence', label: 'Intelligence', icon: KeyRound },
  { id: 'models', label: 'Models', icon: Cpu },
  { id: 'workforce', label: 'Workforce', icon: Users },
  { id: 'tasks', label: 'Tasks', icon: ListChecks },
  { id: 'usage', label: 'Usage', icon: BarChart3 },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'cli', label: 'CLI', icon: Terminal },
  { id: 'settings', label: 'Settings', icon: Settings },
];

interface AppShellProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  connectionState: ConnectionState;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activeSection,
  onSelectSection,
  connectionState,
  children,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const donateActive = activeSection === 'donate';

  const navigateToDonate = () => {
    onSelectSection('donate');
    setMobileOpen(false);
  };

  const renderSidebarContent = (collapsed: boolean) => (
    <div className="flex flex-col h-full">
      <div className={`px-4 pt-7 pb-6 flex items-center ${collapsed ? 'justify-center' : 'justify-between'}`}>
        {!collapsed && <AgenticWordmark size="md" />}
        {collapsed && (
          <span className="w-8 h-8 rounded-md bg-panel border border-border-subtle flex items-center justify-center font-mono font-bold text-xs text-ink-primary">
            AS
          </span>
        )}
        <button
          type="button"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
          className="hidden lg:flex p-1.5 text-ink-muted hover:text-ink-primary rounded-md hover:bg-panel cursor-pointer transition-colors"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </button>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 px-3 py-2 space-y-0.5 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={collapsed ? item.label : undefined}
              onClick={() => {
                onSelectSection(item.id);
                setMobileOpen(false);
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center ${
                collapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2'
              } rounded-md text-sm transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-panel-hover text-ink-primary font-medium'
                  : 'text-ink-secondary hover:text-ink-primary hover:bg-panel'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-ink-primary' : 'text-ink-muted'}`} />
              {!collapsed && <span>{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className="px-3 py-3 border-t border-border-subtle space-y-1">
        <button
          type="button"
          onClick={navigateToDonate}
          title={collapsed ? 'Donate' : undefined}
          aria-current={donateActive ? 'page' : undefined}
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0 py-2.5' : 'gap-2.5 px-3 py-2'
          } rounded-md text-sm font-medium border transition-colors whitespace-nowrap cursor-pointer ${
            donateActive
              ? 'bg-accent border-accent text-white'
              : 'bg-panel border-border-strong text-ink-primary hover:bg-panel-hover'
          }`}
        >
          <Heart className={`w-4 h-4 shrink-0 ${donateActive ? 'text-white' : 'text-accent-hover'}`} />
          {!collapsed && <span>Donate</span>}
        </button>

        {!collapsed && connectionState !== 'connected' && (
          <div className="px-3 pt-1 text-[11px] text-ink-muted">
            {connectionState === 'reconnecting' ? 'Reconnecting...' : 'Connecting...'}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen gloss-canvas text-ink-primary flex">
      {/* Desktop sidebar */}
      <aside
        className={`hidden lg:flex lg:shrink-0 lg:flex-col bg-surface border-r border-border-subtle sticky top-0 h-screen transition-all duration-200 ${
          sidebarCollapsed ? 'lg:w-16' : 'lg:w-64'
        }`}
      >
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 max-w-[82vw] bg-surface border-r border-border-strong h-full flex flex-col">
            <div className="flex justify-end p-2">
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setMobileOpen(false)}
                className="p-1.5 text-ink-secondary hover:text-ink-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-hidden">{renderSidebarContent(false)}</div>
          </div>
          <button
            type="button"
            aria-label="Dismiss navigation overlay"
            className="flex-1 bg-black/70 cursor-pointer"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main workspace with persistent top donate banner */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header
          aria-label="Support Agentic Systems"
          className="sticky top-0 z-30 bg-surface border-b border-border-subtle"
        >
          <div className="px-4 sm:px-8 lg:px-10 py-2.5 max-w-[1440px] w-full mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                aria-label="Open navigation"
                onClick={() => setMobileOpen(true)}
                className="lg:hidden inline-flex items-center justify-center p-1.5 rounded-md text-ink-secondary bg-panel border border-border-subtle hover:text-ink-primary cursor-pointer shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
              <Heart className="w-3.5 h-3.5 text-accent-hover shrink-0" />
              <p className="text-xs sm:text-[13px] text-ink-secondary truncate">
                <span className="hidden sm:inline">
                  <span className="text-ink-primary font-medium">Are you enjoying Agentic Systems?</span>{' '}
                  Donate pls to encourage us to do more.
                </span>
                <span className="sm:hidden text-ink-primary font-medium">
                  Donate pls — support Agentic
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={navigateToDonate}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                donateActive
                  ? 'bg-panel-hover border-border-strong text-ink-primary'
                  : 'bg-accent border-accent text-white hover:bg-accent-pressed'
              }`}
            >
              <Heart className="w-3.5 h-3.5 shrink-0" />
              <span>Donate</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-5 sm:px-8 lg:px-10 py-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
