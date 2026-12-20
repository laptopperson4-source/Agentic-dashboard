import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Cpu,
  KeyRound,
  LayoutGrid,
  ListChecks,
  Menu,
  Settings,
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

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="px-5 pt-7 pb-6">
        <AgenticWordmark size="md" />
      </div>

      <nav aria-label="Primary navigation" className="flex-1 px-3 py-2 space-y-0.5 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                setMobileOpen(false);
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-panel-hover text-ink-primary font-medium'
                  : 'text-ink-secondary hover:text-ink-primary hover:bg-panel'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-ink-primary' : 'text-ink-muted'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {connectionState !== 'connected' && (
        <div className="px-5 py-3 text-[11px] text-ink-muted">
          {connectionState === 'reconnecting' ? 'Reconnecting...' : 'Connecting...'}
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas text-ink-primary flex">
      {/* Desktop sidebar — no header bar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col bg-surface border-r border-border-subtle sticky top-0 h-screen">
        {renderSidebarContent()}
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
            <div className="flex-1 overflow-hidden">{renderSidebarContent()}</div>
          </div>
          <button
            type="button"
            aria-label="Dismiss navigation overlay"
            className="flex-1 bg-black/70 cursor-pointer"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main headerless workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <main className="flex-1 px-5 sm:px-8 lg:px-10 py-8 max-w-[1440px] w-full mx-auto">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setMobileOpen(true)}
            className="lg:hidden mb-6 inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs text-ink-secondary bg-surface border border-border-subtle hover:text-ink-primary cursor-pointer"
          >
            <Menu className="w-4 h-4" />
            <span>Menu</span>
          </button>
          {children}
        </main>
      </div>
    </div>
  );
};
