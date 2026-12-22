import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { DashboardSnapshot, NavSection } from './shared/types';
import { api, subscribeEvents, type ConnectionState } from './lib/api';
import { SetupWizard } from './components/SetupWizard';
import { AppShell } from './components/AppShell';
import { AgenticLoader } from './components/AgenticWordmark';
import { OverviewView } from './components/views/OverviewView';
import { IntelligenceView } from './components/views/IntelligenceView';
import { ModelsView } from './components/views/ModelsView';
import { WorkforceView } from './components/views/WorkforceView';
import { TasksView } from './components/views/TasksView';
import { UsageView } from './components/views/UsageView';
import { ActivityView } from './components/views/ActivityView';
import { CliView } from './components/views/CliView';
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
  'cli',
  'settings',
  'donate',
];

function extractDonateReference(): string | null {
  const searchParams = new URLSearchParams(window.location.search);
  const direct = searchParams.get('reference') || searchParams.get('trxref');
  if (direct && direct.trim()) return direct.trim();
  const hash = window.location.hash;
  const qIdx = hash.indexOf('?');
  if (qIdx >= 0) {
    const hashParams = new URLSearchParams(hash.slice(qIdx + 1));
    const fromHash = hashParams.get('reference') || hashParams.get('trxref');
    if (fromHash && fromHash.trim()) return fromHash.trim();
  }
  return null;
}

function getInitialSection(): NavSection {
  if (extractDonateReference()) return 'donate';
  const rawHash = window.location.hash.replace(/^#\/?/, '').split('?')[0].toLowerCase() as NavSection;
  if (VALID_SECTIONS.includes(rawHash)) return rawHash;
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
    const search = window.location.search;
    window.history.replaceState(null, '', `${window.location.pathname}${search}#${section}`);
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
    const onHashChange = () => {
      setActiveSection(getInitialSection());
    };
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
        <div className="max-w-md w-full bg-panel border border-border-subtle rounded-2xl shadow-raised p-8 space-y-4 text-center">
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
    return <AgenticLoader />;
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
      badges={{
        overview: snapshot.pendingApprovals.filter((a) => a.status === 'pending').length,
        tasks: snapshot.tasks.filter((t) => t.status === 'queued' || t.status === 'in-progress').length,
      }}
    >
      {activeSection === 'overview' && (
        <OverviewView
          snapshot={snapshot}
          onNavigate={handleSelectSection}
          onSnapshot={setSnapshot}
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
      {activeSection === 'cli' && <CliView />}
      {activeSection === 'settings' && (
        <SettingsView
          snapshot={snapshot}
          onSnapshot={setSnapshot}
          onOpenSetup={() => setBypassSetupPreview(false)}
        />
      )}
      {activeSection === 'donate' && <DonateView snapshot={snapshot} />}
    </AppShell>
  );
}
