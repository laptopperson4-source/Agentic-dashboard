import React from 'react';
import { computeOverviewMetrics, formatTimestamp, formatTokens } from '../../shared/logic';
import type { DashboardSnapshot, NavSection } from '../../shared/types';
import { Button, StatusLabel } from '../ui/Primitives';

interface OverviewViewProps {
  snapshot: DashboardSnapshot;
  onNavigate: (section: NavSection) => void;
  onSpawnAgent?: () => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  snapshot,
  onNavigate,
  onSpawnAgent,
}) => {
  const metrics = computeOverviewMetrics(snapshot);
  const activeAgents = snapshot.agents.filter(
    (a) => !a.paused && ['working', 'thinking', 'researching', 'testing', 'waiting'].includes(a.status),
  );
  const pendingTasks = snapshot.tasks.filter(
    (t) => t.status === 'queued' || t.status === 'in-progress' || t.status === 'blocked',
  );
  const recentActivity = snapshot.activity.slice(0, 10);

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

        {/* Single unified hairline metric strip (replaces boxed cards) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 border-y border-border-subtle">
          <div className="py-5 pr-4 sm:pr-6">
            <div className="text-xs text-ink-secondary">Active agents</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-ink-primary">
              {metrics.activeAgents}
            </div>
            <div className="mt-1 text-[11px] text-ink-muted">
              {metrics.idleAgents} idle
            </div>
          </div>
          <div className="py-5 pl-4 sm:px-6 border-l border-border-subtle">
            <div className="text-xs text-ink-secondary">Open tasks</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-ink-primary">
              {metrics.queuedTasks + metrics.inProgressTasks}
            </div>
            <div className="mt-1 text-[11px] text-ink-muted">
              {metrics.completedTasks} done
            </div>
          </div>
          <div className="py-5 pr-4 sm:px-6 border-t border-border-subtle sm:border-t-0 sm:border-l">
            <div className="text-xs text-ink-secondary">Tokens</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-ink-primary">
              {formatTokens(metrics.totalTokensConsumed)}
            </div>
            <div className="mt-1 text-[11px] text-ink-muted">
              {metrics.totalRequests} requests
            </div>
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
            <div className="mt-1 text-[11px] text-ink-muted">
              {metrics.blockedTasks} blocked
            </div>
          </div>
        </div>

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
