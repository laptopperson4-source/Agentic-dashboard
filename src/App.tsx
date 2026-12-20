import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { DashboardSnapshot, NavSection } from './shared/types';
import { api, subscribeEvents, type ConnectionState } from './lib/api';
import { SetupWizard } from './components/SetupWizard';
import { AppShell } from './components/AppShell';
import { OverviewView } from './components/views/OverviewView';
import { IntelligenceView } from './components/views/IntelligenceView';
import { ModelsView } from './components/views/ModelsView';
import { WorkforceView } from './components/views/WorkforceView';
import { TasksView } from './components/views/TasksView';
import { UsageView } from './components/views/UsageView';
import { ActivityView } from './components/views/ActivityView';
import { SettingsView } from './components/views/SettingsView';
import { DonateView } from './components/views/DonateView';
import { Button } from './components/ui/Primitives';

const VALID_SECTIONS: NavSection[] = [
  'overview',
  'intelligence',
  'models',
  'workforce',
  'tasks',
  'usage',
  'activity',
  'settings',
  'donate',
];

function getInitialSection(): NavSection {
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase() as NavSection;
  if (VALID_SECTIONS.includes(hash)) return hash;
  return 'overview';
}

export default function App() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [activeSection, setActiveSection] = useState<NavSection>(getInitialSection);
  const [bypassSetupPreview, setBypassSetupPreview] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') === '1';
  });
  const [spawnModalRequested, setSpawnModalRequested] = useState(false);

  const handleOpenSpawnModal = useCallback(() => {
    setSpawnModalRequested(true);
    setActiveSection('workforce');
    window.history.replaceState(null, '', '#workforce');
  }, []);

  const handleSelectSection = useCallback((section: NavSection) => {
    setActiveSection(section);
    window.history.replaceState(null, '', `#${section}`);
  }, []);

  const fetchInitial = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await api.getState();
      setSnapshot(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach local Agentic backend.');
    }
  }, []);

  useEffect(() => {
    fetchInitial();
    const unsubscribe = subscribeEvents({
      onSnapshot: (next) => {
        setSnapshot(next);
        setLoadError(null);
      },
      onConnectionChange: setConnectionState,
    });
    return unsubscribe;
  }, [fetchInitial]);

  useEffect(() => {
    const onHashChange = () => setActiveSection(getInitialSection());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Paystack may return to the local root URL with a transaction reference.
  // Switch to Donate before the view reads and verifies that reference.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('reference') || params.has('trxref')) {
      setActiveSection('donate');
    }
  }, []);

  if (loadError && !snapshot) {
    return (
      <div className="min-h-screen bg-canvas text-ink-primary flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-panel border border-border-subtle rounded-lg p-6 space-y-4 text-center">
          <h1 className="text-base font-semibold">Cannot connect to local Agentic runtime</h1>
          <p className="text-xs text-ink-secondary leading-relaxed">{loadError}</p>
          <div className="flex justify-center">
            <Button variant="primary" size="sm" onClick={fetchInitial}>
              <RefreshCw className="w-3.5 h-3.5" />
              Retry connection
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="min-h-screen bg-canvas text-ink-primary flex items-center justify-center p-6">
        <div className="text-xs text-ink-secondary font-mono">Loading Agentic runtime state...</div>
      </div>
    );
  }

  if (!snapshot.onboardingCompleted && !bypassSetupPreview) {
    return (
      <SetupWizard
        snapshot={snapshot}
        onSnapshot={setSnapshot}
        onComplete={() => {
          setBypassSetupPreview(false);
          handleSelectSection('overview');
        }}
      />
    );
  }

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={handleSelectSection}
      connectionState={connectionState}
    >
      {activeSection === 'overview' && (
        <OverviewView
          snapshot={snapshot}
          onNavigate={handleSelectSection}
          onSpawnAgent={handleOpenSpawnModal}
        />
      )}
      {activeSection === 'intelligence' && (
        <IntelligenceView snapshot={snapshot} onSnapshot={setSnapshot} />
      )}
      {activeSection === 'models' && (
        <ModelsView
          snapshot={snapshot}
          onSnapshot={setSnapshot}
          onNavigate={handleSelectSection}
        />
      )}
      {activeSection === 'workforce' && (
        <WorkforceView
          snapshot={snapshot}
          onSnapshot={setSnapshot}
          openSpawnOnMount={spawnModalRequested}
          onSpawnModalOpened={() => setSpawnModalRequested(false)}
        />
      )}
      {activeSection === 'tasks' && (
        <TasksView snapshot={snapshot} onSnapshot={setSnapshot} />
      )}
      {activeSection === 'usage' && (
        <UsageView snapshot={snapshot} onSnapshot={setSnapshot} />
      )}
      {activeSection === 'activity' && (
        <ActivityView snapshot={snapshot} onSnapshot={setSnapshot} />
      )}
      {activeSection === 'settings' && (
        <SettingsView
          snapshot={snapshot}
          onSnapshot={setSnapshot}
          onOpenSetup={() => setBypassSetupPreview(false)}
        />
      )}
      {activeSection === 'donate' && <DonateView />}
    </AppShell>
  );
}
