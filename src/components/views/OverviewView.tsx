import React, { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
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
import { Button, Card, EmptyState, MetricTile, StatusLabel, Toggle } from '../ui/Primitives';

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

  const openTasks = metrics.queuedTasks + metrics.inProgressTasks;
  const slotCount = Math.max(1, Math.min(snapshot.settings.runtime.maxConcurrentAgents || 1, 24));
  const slotsFilled = Math.round(capacityUsed * slotCount);
  const heroLine =
    metrics.activeAgents === 0
      ? 'No agents are running right now.'
      : `${metrics.activeAgents} ${metrics.activeAgents === 1 ? 'agent is' : 'agents are'} working across ${openTasks} open ${openTasks === 1 ? 'task' : 'tasks'}.`;

  return (
    <div className="space-y-6">
      {/* Approvals interrupt everything: agents are paused until these are decided */}
      {pendingApprovals.length > 0 && (
        <section aria-label="Pending approvals" className="rounded-2xl border border-[#5A4218] bg-[#221A0E] p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-6">
            <h2 className="text-2xl font-semibold tracking-tight text-[#FCD34D]">
              {pendingApprovals.length} {pendingApprovals.length === 1 ? 'action needs' : 'actions need'} your approval
            </h2>
            <p className="text-sm text-ink-secondary">Agents are paused until you decide.</p>
          </div>
          <ul className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {pendingApprovals.map((item) => (
              <li key={item.id} className="rounded-xl border border-[#3D2D12] bg-canvas/60 p-5 flex flex-col gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-semibold text-ink-primary">{item.agentName}</span>
                    <StatusLabel
                      label={item.destructive ? 'Destructive action' : 'Read-only'}
                      tone={item.destructive ? 'amber' : 'blue'}
                    />
                  </div>
                  <div className="text-base text-ink-primary">{item.summary}</div>
                  <div className="text-sm text-ink-secondary">{item.reason}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={resolvingId === item.id}
                    onClick={() => void handleApprovalDecision(item.id, 'approve')}
                  >
                    {resolvingId === item.id ? 'Applying...' : 'Approve'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={resolvingId === item.id}
                    onClick={() => void handleApprovalDecision(item.id, 'deny')}
                  >
                    Deny
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Hero + approval policy */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section
          aria-label="Workforce status"
          className="lg:col-span-8 rounded-2xl border border-border-subtle bg-panel p-8 lg:p-10 flex flex-col justify-between gap-12 min-h-[340px]"
        >
          <div className="space-y-5">
            <StatusLabel label={`Runtime ${healthLabel.toLowerCase()}`} tone={healthTone} className="text-sm" />
            <h1 className="text-4xl lg:text-5xl font-semibold tracking-tight text-ink-primary leading-[1.1] max-w-2xl">
              {heroLine}
            </h1>
          </div>

          <div className="space-y-6">
            <div className="space-y-3">
              <div className="flex items-baseline justify-between text-sm">
                <span className="text-ink-secondary">Concurrency slots in use</span>
                <span className="font-mono tabular-nums text-ink-primary">
                  {metrics.activeAgents} / {snapshot.settings.runtime.maxConcurrentAgents}
                </span>
              </div>
              <div
                className="flex gap-1.5"
                role="progressbar"
                aria-label="Concurrency slots in use"
                aria-valuemin={0}
                aria-valuemax={snapshot.settings.runtime.maxConcurrentAgents}
                aria-valuenow={metrics.activeAgents}
              >
                {Array.from({ length: slotCount }, (_, idx) => (
                  <span key={idx} className="slot-block flex-1" data-on={idx < slotsFilled} />
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" onClick={() => (onSpawnAgent ? onSpawnAgent() : onNavigate('workforce'))}>
                Spawn agent
              </Button>
              <Button variant="secondary" onClick={() => onNavigate('tasks')}>
                Add a task
              </Button>
            </div>
          </div>
        </section>

        <Card
          className="lg:col-span-4"
          title="Approval policy"
          description={savingSafety ? 'Saving...' : `Currently: ${safetyBadgeLabel.toLowerCase()}`}
        >
          {safetyError && (
            <div className="mb-4 px-4 py-2.5 rounded-lg border border-[#59242B] bg-[#2A1417] text-xs text-[#FCA5A5]">
              {safetyError}
            </div>
          )}
          <div role="radiogroup" aria-label="Agent approval mode" className="space-y-3">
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
                  className={`w-full text-left p-4 rounded-xl border transition-colors cursor-pointer disabled:opacity-60 ${
                    selected
                      ? 'bg-canvas border-accent text-ink-primary shadow-glow'
                      : 'bg-transparent border-border-subtle text-ink-secondary hover:border-border-strong hover:text-ink-primary'
                  }`}
                >
                  <div className="text-sm font-medium text-ink-primary">{policy.title}</div>
                  <div className="mt-1 text-xs text-ink-secondary leading-relaxed">{policy.description}</div>
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Key figures */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
        <MetricTile label="Active agents" value={metrics.activeAgents} subtext={`${metrics.idleAgents} idle`} />
        <MetricTile label="Open tasks" value={openTasks} subtext={`${metrics.completedTasks} completed`} />
        <MetricTile
          label="Tokens used"
          value={formatTokens(metrics.totalTokensConsumed)}
          subtext={`${metrics.totalRequests} requests`}
        />
        <MetricTile
          label="Failed tasks"
          value={metrics.failedTasks}
          subtext={`${metrics.blockedTasks} blocked`}
          tone={metrics.failedTasks > 0 ? 'danger' : 'default'}
        />
      </div>

      {/* Workforce and queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card
          className="lg:col-span-7"
          title="Workforce"
          description={`${activeAgents.length} active of ${snapshot.agents.length} agents`}
          flush
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('workforce')}>
              Open
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          }
        >
          {activeAgents.length === 0 ? (
            <div className="px-6 pb-6">
              <EmptyState
                bare
                title="No active agents"
                description="Spawn an agent to start working through your task queue."
                action={
                  <Button variant="secondary" size="sm" onClick={() => (onSpawnAgent ? onSpawnAgent() : onNavigate('workforce'))}>
                    Spawn agent
                  </Button>
                }
              />
            </div>
          ) : (
            <ul className="border-t border-border-subtle divide-y divide-border-subtle">
              {activeAgents.map((agent) => (
                <li key={agent.id} className="px-6 py-4 flex items-center gap-4 hover:bg-panel-hover/40 transition-colors">
                  <span
                    aria-hidden="true"
                    className="w-11 h-11 rounded-xl bg-canvas border border-border-strong flex items-center justify-center font-mono text-sm font-medium text-ink-primary shrink-0"
                  >
                    {agent.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2.5">
                      <span className="text-sm font-semibold text-ink-primary truncate">{agent.name}</span>
                      <span className="text-xs text-ink-muted capitalize">{agent.role}</span>
                    </div>
                    <div className="text-xs text-ink-secondary truncate mt-1">{agent.lastAction}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <StatusLabel
                      label={agent.status}
                      tone={agent.status === 'working' ? 'green' : agent.status === 'testing' ? 'violet' : 'blue'}
                      className="capitalize"
                    />
                    <div className="font-mono tabular-nums text-xs text-ink-muted mt-1">
                      {formatTokens(agent.inputTokens + agent.outputTokens)} tokens
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          className="lg:col-span-5"
          title="Task queue"
          description={`${pendingTasks.length} queued, running or blocked`}
          flush
          action={
            <Button variant="secondary" size="sm" onClick={() => onNavigate('tasks')}>
              View all
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          }
        >
          {pendingTasks.length === 0 ? (
            <div className="px-6 pb-6">
              <EmptyState
                bare
                title="Queue is clear"
                description="No tasks are queued or running. Add one to put your agents to work."
                action={
                  <Button variant="secondary" size="sm" onClick={() => onNavigate('tasks')}>
                    Add task
                  </Button>
                }
              />
            </div>
          ) : (
            <ul className="border-t border-border-subtle divide-y divide-border-subtle">
              {pendingTasks.slice(0, 6).map((task) => (
                <li key={task.id} className="px-6 py-4 flex items-center justify-between gap-4 hover:bg-panel-hover/40 transition-colors">
                  <div className="min-w-0">
                    <div className="text-sm text-ink-primary truncate">{task.title}</div>
                    {task.requiredRole && <div className="text-xs text-ink-muted capitalize mt-1">{task.requiredRole}</div>}
                  </div>
                  <StatusLabel
                    label={task.status}
                    tone={task.status === 'in-progress' ? 'blue' : task.status === 'blocked' ? 'amber' : 'neutral'}
                    className="capitalize"
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {/* Capabilities */}
      <Card title="Capabilities" description="Choose which operations agents may run in the workspace.">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
          {[
            {
              key: 'allowCommandExecution' as const,
              label: 'Command execution',
              description: 'Run build, lint, runtime version checks, and skill scripts.',
            },
            {
              key: 'allowFileReads' as const,
              label: 'File reads',
              description: 'List project folders, inspect media, and read workspace files.',
            },
            {
              key: 'allowFileWrites' as const,
              label: 'File writes',
              description: 'Create or overwrite source files inside the project root.',
            },
            {
              key: 'allowDependencyInstall' as const,
              label: 'Dependency installation',
              description: 'Install project packages and import external agent skills.',
            },
            {
              key: 'allowGitOperations' as const,
              label: 'Git operations',
              description: 'Inspect repository status and workspace diffs.',
            },
          ].map((cap) => (
            <div key={cap.key} className="rounded-xl border border-border-subtle bg-canvas/50 px-4 py-2">
              <Toggle
                label={cap.label}
                description={cap.description}
                checked={permissions[cap.key]}
                disabled={savingSafety}
                onChange={(next) => void updateSafety({ [cap.key]: next } as Partial<ProjectPermissionsSettings>)}
              />
            </div>
          ))}
        </div>
      </Card>

      {/* Activity and system */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card
          className="lg:col-span-7"
          title="Recent activity"
          action={
            recentActivity.length > 0 ? (
              <Button variant="secondary" size="sm" onClick={() => onNavigate('activity')}>
                View all
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
            ) : undefined
          }
        >
          {recentActivity.length === 0 ? (
            <p className="text-sm text-ink-muted">No events yet. Agent activity will appear here as it happens.</p>
          ) : (
            <ol className="timeline-rail space-y-5">
              {recentActivity.map((event) => (
                <li key={event.id} className="relative pl-7">
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-[7px] w-[7px] h-[7px] rounded-[2px] bg-border-strong"
                  />
                  <div className="text-sm text-ink-primary leading-snug">{event.summary}</div>
                  <div className="text-xs font-mono text-ink-muted mt-1">
                    {formatTimestamp(event.timestamp, snapshot.settings.dashboard.relativeTimestamps)}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card className="lg:col-span-5" title="System" description={`Runtime ${healthLabel.toLowerCase()}`}>
          <dl className="divide-y divide-border-subtle border-t border-border-subtle text-sm">
            {[
              {
                label: 'Connected providers',
                value: `${metrics.connectedProviders} / ${metrics.totalCredentials}`,
                to: 'intelligence' as NavSection,
              },
              { label: 'Enabled models', value: `${metrics.enabledModels} / ${metrics.totalModels}`, to: 'models' as NavSection },
              { label: 'Pending approvals', value: String(pendingApprovals.length) },
              { label: 'Rate-limit events', value: String(metrics.rateLimitEvents) },
              { label: 'Failed requests', value: String(metrics.failedRequests) },
            ].map((row) => (
              <div key={row.label} className="py-3.5 flex items-center justify-between">
                <dt className="text-ink-secondary">{row.label}</dt>
                <dd>
                  {row.to ? (
                    <button
                      type="button"
                      onClick={() => onNavigate(row.to!)}
                      className="font-mono tabular-nums text-ink-primary hover:text-accent-hover cursor-pointer"
                    >
                      {row.value}
                    </button>
                  ) : (
                    <span className="font-mono tabular-nums text-ink-primary">{row.value}</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-5">
            <Button variant="secondary" size="sm" onClick={() => onNavigate('cli')}>
              Open CLI docs
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
};
