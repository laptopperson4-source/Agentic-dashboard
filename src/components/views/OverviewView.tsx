import React, { useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  computeOverviewMetrics,
  formatTimestamp,
  formatTokens,
  normalizeSafetyPermissions,
} from '../../shared/logic';
import type {
  AgentApprovalMode,
  DashboardSnapshot,
  NavSection,
  ProjectPermissionsSettings,
} from '../../shared/types';
import { api } from '../../lib/api';
import { Button, StatusLabel, Toggle } from '../ui/Primitives';

interface OverviewViewProps {
  snapshot: DashboardSnapshot;
  onNavigate: (section: NavSection) => void;
  onSnapshot: (snapshot: DashboardSnapshot) => void;
  onSpawnAgent?: () => void;
}

const APPROVAL_POLICIES: Array<{
  mode: AgentApprovalMode;
  title: string;
  description: string;
}> = [
  {
    mode: 'always',
    title: 'Always require user approval',
    description: 'Pause and ask before every workspace read, file edit, install, or command.',
  },
  {
    mode: 'destructive-only',
    title: 'Approval only for destructive work',
    description: 'Read files automatically; require approval before writing, installing, or building.',
  },
  {
    mode: 'autonomous',
    title: 'Run destructive without approval',
    description: 'Execute permitted edits, dependency installs, and build commands autonomously.',
  },
];

export const OverviewView: React.FC<OverviewViewProps> = ({
  snapshot,
  onNavigate,
  onSnapshot,
  onSpawnAgent,
}) => {
  const [savingSafety, setSavingSafety] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [safetyError, setSafetyError] = useState<string | null>(null);

  const metrics = computeOverviewMetrics(snapshot);
  const activeAgents = snapshot.agents.filter(
    (a) => !a.paused && ['working', 'thinking', 'researching', 'testing', 'waiting'].includes(a.status),
  );
  const pendingTasks = snapshot.tasks.filter(
    (t) => t.status === 'queued' || t.status === 'in-progress' || t.status === 'blocked',
  );
  const pendingApprovals = snapshot.pendingApprovals.filter((a) => a.status === 'pending');
  const recentActivity = snapshot.activity.slice(0, 10);

  const permissions = snapshot.settings.projectPermissions;

  const updateSafety = async (patch: Partial<ProjectPermissionsSettings>) => {
    setSavingSafety(true);
    setSafetyError(null);
    try {
      const normalized = normalizeSafetyPermissions(permissions, patch);
      const res = await api.updateSettings({ projectPermissions: normalized });
      onSnapshot(res.snapshot);
    } catch (err) {
      setSafetyError(err instanceof Error ? err.message : 'Unable to update safety policy.');
    } finally {
      setSavingSafety(false);
    }
  };

  const handleApprovalDecision = async (id: string, decision: 'approve' | 'deny') => {
    setResolvingId(id);
    setSafetyError(null);
    try {
      const res = decision === 'approve' ? await api.approveAction(id) : await api.denyAction(id);
      onSnapshot(res.snapshot);
    } catch (err) {
      setSafetyError(err instanceof Error ? err.message : 'Could not record approval decision.');
    } finally {
      setResolvingId(null);
    }
  };

  const safetyBadgeLabel =
    permissions.approvalMode === 'always'
      ? 'Always approve'
      : permissions.approvalMode === 'autonomous'
        ? 'Autonomous'
        : 'Approve destructive';

  const safetyBadgeTone =
    permissions.approvalMode === 'always'
      ? 'green'
      : permissions.approvalMode === 'autonomous'
        ? 'amber'
        : 'blue';

  const healthLabel =
    metrics.runtimeHealth === 'nominal'
      ? 'Nominal'
      : metrics.runtimeHealth === 'degraded'
        ? 'Degraded'
        : metrics.runtimeHealth === 'attention'
          ? 'Attention'
          : 'Unconfigured';

  const healthTone =
    metrics.runtimeHealth === 'nominal'
      ? 'green'
      : metrics.runtimeHealth === 'degraded'
        ? 'amber'
        : metrics.runtimeHealth === 'attention'
          ? 'red'
          : 'neutral';

  const capacityUsed = Math.min(
    1,
    snapshot.settings.runtime.maxConcurrentAgents > 0
      ? metrics.activeAgents / snapshot.settings.runtime.maxConcurrentAgents
      : 0,
  );

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 xl:gap-0">
      {/* Primary left operational workspace */}
      <div className="xl:col-span-8 xl:pr-10 space-y-10 min-w-0">
        {/* Title & primary action */}
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold text-ink-primary tracking-tight">Overview</h1>
          <Button
            variant="primary"
            size="sm"
            onClick={() => (onSpawnAgent ? onSpawnAgent() : onNavigate('workforce'))}
          >
            Spawn agent
          </Button>
        </div>

        {/* Single unified hairline metric strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 border-y border-border-subtle">
          <div className="py-5 pr-4 sm:pr-6">
            <div className="text-xs text-ink-secondary">Active agents</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-ink-primary">
              {metrics.activeAgents}
            </div>
            <div className="mt-1 text-[11px] text-ink-muted">{metrics.idleAgents} idle</div>
          </div>
          <div className="py-5 pl-4 sm:px-6 border-l border-border-subtle">
            <div className="text-xs text-ink-secondary">Open tasks</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-ink-primary">
              {metrics.queuedTasks + metrics.inProgressTasks}
            </div>
            <div className="mt-1 text-[11px] text-ink-muted">{metrics.completedTasks} done</div>
          </div>
          <div className="py-5 pr-4 sm:px-6 border-t border-border-subtle sm:border-t-0 sm:border-l">
            <div className="text-xs text-ink-secondary">Tokens</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-ink-primary">
              {formatTokens(metrics.totalTokensConsumed)}
            </div>
            <div className="mt-1 text-[11px] text-ink-muted">{metrics.totalRequests} requests</div>
          </div>
          <div className="py-5 pl-4 sm:pl-6 border-t border-l border-border-subtle sm:border-t-0">
            <div className="text-xs text-ink-secondary">Failed tasks</div>
            <div
              className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${
                metrics.failedTasks > 0 ? 'text-[#F87171]' : 'text-ink-primary'
              }`}
            >
              {metrics.failedTasks}
            </div>
            <div className="mt-1 text-[11px] text-ink-muted">{metrics.blockedTasks} blocked</div>
          </div>
        </div>

        {/* Agent safety & approval controls */}
        <section aria-label="Agent safety options" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {permissions.approvalMode === 'autonomous' ? (
                <ShieldAlert className="w-4 h-4 text-[#FBBF24] shrink-0" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-accent-hover shrink-0" aria-hidden="true" />
              )}
              <h2 className="text-sm font-semibold text-ink-primary">Agent safety & approvals</h2>
            </div>
            <div className="flex items-center gap-3">
              {savingSafety && <span className="text-[11px] text-ink-muted">Saving...</span>}
              <StatusLabel label={safetyBadgeLabel} tone={safetyBadgeTone} />
            </div>
          </div>

          {safetyError && (
            <div className="px-3.5 py-2 rounded-md border border-[#59242B] bg-[#2A1417] text-xs text-[#FCA5A5]">
              {safetyError}
            </div>
          )}

          {/* 2-column card layout for safety and approvals */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left Column: Approval policy & Pending Queue */}
            <div className="lg:col-span-6 space-y-4">
              <div className="bg-panel border border-border-subtle rounded-lg p-4 space-y-3">
                <div className="text-xs font-semibold text-ink-primary uppercase tracking-wider">Approval policy</div>
                <div role="radiogroup" aria-label="Agent approval mode" className="space-y-2">
                  {APPROVAL_POLICIES.map((policy) => {
                    const selected = permissions.approvalMode === policy.mode;
                    return (
                      <button
                        key={policy.mode}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={savingSafety}
                        onClick={() => void updateSafety({ approvalMode: policy.mode })}
                        className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer disabled:opacity-60 flex items-start gap-3 ${
                          selected
                            ? 'bg-surface border-accent text-ink-primary shadow-xs'
                            : 'bg-panel border-border-subtle text-ink-secondary hover:border-border-strong hover:text-ink-primary'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`w-4 h-4 rounded-full border mt-0.5 flex items-center justify-center shrink-0 ${
                            selected ? 'border-accent bg-accent/10' : 'border-border-strong'
                          }`}
                        >
                          {selected && <span className="w-2 h-2 rounded-full bg-accent" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-ink-primary">{policy.title}</div>
                          <div className="mt-0.5 text-[11px] text-ink-secondary leading-relaxed">
                            {policy.description}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {pendingApprovals.length > 0 && (
                <div className="border border-[#5A4218] bg-[#221A0E] rounded-lg divide-y divide-[#3D2D12]">
                  <div className="px-4 py-2.5 text-xs font-semibold text-[#FCD34D] flex items-center justify-between">
                    <span>Pending approvals ({pendingApprovals.length})</span>
                  </div>
                  {pendingApprovals.map((item) => (
                    <div key={item.id} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-ink-primary">{item.agentName}</span>
                        <StatusLabel
                          label={item.destructive ? 'Destructive action' : 'Read-only'}
                          tone={item.destructive ? 'amber' : 'blue'}
                        />
                      </div>
                      <div className="text-xs text-ink-primary font-medium">{item.summary}</div>
                      <div className="text-[11px] text-ink-secondary">{item.reason}</div>
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={resolvingId === item.id}
                          onClick={() => void handleApprovalDecision(item.id, 'deny')}
                        >
                          Deny
                        </Button>
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={resolvingId === item.id}
                          onClick={() => void handleApprovalDecision(item.id, 'approve')}
                        >
                          {resolvingId === item.id ? 'Applying...' : 'Approve'}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Right Column: Granular capability toggles */}
            <div className="lg:col-span-6 bg-panel border border-border-subtle rounded-lg p-4 space-y-4 flex flex-col justify-between">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-ink-primary uppercase tracking-wider">Granular capabilities</div>
                <p className="text-[11px] text-ink-secondary">Control exactly what operations agents are permitted to execute in the workspace.</p>
              </div>

              <div className="space-y-3 pt-1">
                <Toggle
                  label="Allow command execution"
                  description="Run build, lint, runtime version checks, and skill scripts."
                  checked={permissions.allowCommandExecution}
                  disabled={savingSafety}
                  onChange={(allowCommandExecution) =>
                    void updateSafety({ allowCommandExecution })
                  }
                />
                <Toggle
                  label="Allow file reads"
                  description="List project folders, inspect media, and read workspace files."
                  checked={permissions.allowFileReads}
                  disabled={savingSafety}
                  onChange={(allowFileReads) => void updateSafety({ allowFileReads })}
                />
                <Toggle
                  label="Allow file writes"
                  description="Create or overwrite source files inside the project root."
                  checked={permissions.allowFileWrites}
                  disabled={savingSafety}
                  onChange={(allowFileWrites) => void updateSafety({ allowFileWrites })}
                />
                <Toggle
                  label="Allow dependency installation"
                  description="Install project packages and import external agent skills."
                  checked={permissions.allowDependencyInstall}
                  disabled={savingSafety}
                  onChange={(allowDependencyInstall) =>
                    void updateSafety({ allowDependencyInstall })
                  }
                />
                <Toggle
                  label="Allow Git operations"
                  description="Inspect repository status and workspace diffs."
                  checked={permissions.allowGitOperations}
                  disabled={savingSafety}
                  onChange={(allowGitOperations) =>
                    void updateSafety({ allowGitOperations })
                  }
                />
              </div>

              {pendingApprovals.length === 0 && (
                <div className="pt-2 text-xs text-ink-muted flex items-center justify-between border-t border-border-subtle mt-2">
                  <span>No actions awaiting approval.</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('cli')}
                    className="text-ink-secondary hover:text-ink-primary font-mono cursor-pointer"
                  >
                    cli docs →
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Active Workforce */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-ink-primary">Workforce</h2>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('workforce')}>
              Open Workforce
            </Button>
          </div>
          {activeAgents.length === 0 ? (
            <div className="py-8 border-t border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <p className="text-sm text-ink-muted">No active agents running.</p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => (onSpawnAgent ? onSpawnAgent() : onNavigate('workforce'))}
              >
                Spawn agent
              </Button>
            </div>
          ) : (
            <div className="border-t border-border-subtle overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <tbody className="divide-y divide-border-subtle text-xs">
                  {activeAgents.map((agent) => (
                    <tr key={agent.id} className="hover:bg-panel/60">
                      <td className="py-3 pr-4 font-medium text-ink-primary whitespace-nowrap">
                        {agent.name}
                      </td>
                      <td className="py-3 pr-4 text-ink-secondary capitalize whitespace-nowrap">
                        {agent.role}
                      </td>
                      <td className="py-3 pr-4">
                        <StatusLabel
                          label={agent.status}
                          tone={
                            agent.status === 'working'
                              ? 'green'
                              : agent.status === 'testing'
                                ? 'violet'
                                : 'blue'
                          }
                        />
                      </td>
                      <td className="py-3 pr-4 text-ink-secondary truncate max-w-xs">
                        {agent.lastAction}
                      </td>
                      <td className="py-3 text-right font-mono tabular-nums text-ink-primary whitespace-nowrap">
                        {formatTokens(agent.inputTokens + agent.outputTokens)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Active & Queued Tasks */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-ink-primary">Task queue</h2>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('tasks')}>
              View all tasks
            </Button>
          </div>
          {pendingTasks.length === 0 ? (
            <div className="py-8 border-t border-border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <p className="text-sm text-ink-muted">No queued or active tasks.</p>
              <Button variant="secondary" size="sm" onClick={() => onNavigate('tasks')}>
                Add task
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-border-subtle border-t border-border-subtle">
              {pendingTasks.slice(0, 6).map((task) => (
                <div key={task.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                  <div className="min-w-0">
                    <div className="text-sm text-ink-primary truncate">{task.title}</div>
                    {task.requiredRole && (
                      <div className="text-[11px] text-ink-muted capitalize">{task.requiredRole}</div>
                    )}
                  </div>
                  <StatusLabel
                    label={task.status}
                    tone={
                      task.status === 'in-progress'
                        ? 'blue'
                        : task.status === 'blocked'
                          ? 'amber'
                          : 'neutral'
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Right rail: System status & live activity timeline */}
      <aside className="xl:col-span-4 xl:border-l xl:border-border-subtle xl:pl-8 space-y-10 min-w-0">
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink-primary">System</h2>
            <StatusLabel label={healthLabel} tone={healthTone} />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-ink-secondary">Concurrency slots</span>
              <span className="font-mono tabular-nums text-ink-primary">
                {metrics.activeAgents} / {snapshot.settings.runtime.maxConcurrentAgents}
              </span>
            </div>
            <div className="h-1 bg-border-subtle rounded-full overflow-hidden">
              <div
                className="h-full bg-accent transition-transform origin-left"
                style={{ transform: `scaleX(${capacityUsed})` }}
              />
            </div>
          </div>

          <div className="divide-y divide-border-subtle border-t border-border-subtle text-xs">
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-ink-secondary">Connected providers</span>
              <button
                type="button"
                onClick={() => onNavigate('intelligence')}
                className="font-mono tabular-nums text-ink-primary hover:text-accent-hover cursor-pointer"
              >
                {metrics.connectedProviders} / {metrics.totalCredentials}
              </button>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-ink-secondary">Enabled models</span>
              <button
                type="button"
                onClick={() => onNavigate('models')}
                className="font-mono tabular-nums text-ink-primary hover:text-accent-hover cursor-pointer"
              >
                {metrics.enabledModels} / {metrics.totalModels}
              </button>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-ink-secondary">Pending approvals</span>
              <span className="font-mono tabular-nums text-ink-primary">
                {pendingApprovals.length}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-ink-secondary">Rate-limit events</span>
              <span className="font-mono tabular-nums text-ink-primary">
                {metrics.rateLimitEvents}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-ink-secondary">Failed requests</span>
              <span className="font-mono tabular-nums text-ink-primary">
                {metrics.failedRequests}
              </span>
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink-primary">Activity</h2>
            {recentActivity.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => onNavigate('activity')}>
                All
              </Button>
            )}
          </div>

          {recentActivity.length === 0 ? (
            <p className="text-xs text-ink-muted py-4 border-t border-border-subtle">
              No events recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-border-subtle border-t border-border-subtle">
              {recentActivity.map((event) => (
                <div key={event.id} className="py-3 space-y-0.5">
                  <div className="text-xs text-ink-primary leading-snug">{event.summary}</div>
                  <div className="text-[11px] font-mono text-ink-muted">
                    {formatTimestamp(event.timestamp, snapshot.settings.dashboard.relativeTimestamps)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </aside>
    </div>
  );
};
