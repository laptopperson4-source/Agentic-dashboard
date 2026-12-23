import React, { useEffect, useState } from 'react';
import { Pause, Play, Plus, Power, Trash2 } from 'lucide-react';
import {
  filterAgentLogs,
  formatDuration,
  formatTimestamp,
  formatTimestampWithSeconds,
  formatTokens,
} from '../../shared/logic';
import {
  ALL_AGENT_LOG_KINDS,
  ALL_AGENT_ROLES,
  ALL_AGENT_STATUSES,
  type AgentInstance,
  type AgentLogKind,
  type AgentRole,
  type AgentStatus,
  type DashboardSnapshot,
} from '../../shared/types';
import { api } from '../../lib/api';
import {
  Button,
  CliSnippet,
  Drawer,
  EmptyState,
  Field,
  inputClass,
  Modal,
  Panel,
  SectionHeading,
  Select,
  StatusLabel,
  type Tone,
} from '../ui/Primitives';
import { isModelEligibleForRole } from '../../../server/model-routing';

interface WorkforceViewProps {
  snapshot: DashboardSnapshot;
  onSnapshot: (snapshot: DashboardSnapshot) => void;
  openSpawnOnMount?: boolean;
  onSpawnModalOpened?: () => void;
}

function statusTone(status: AgentStatus): Tone {
  switch (status) {
    case 'working':
      return 'green';
    case 'thinking':
    case 'researching':
    case 'waiting':
      return 'blue';
    case 'testing':
      return 'violet';
    case 'blocked':
      return 'amber';
    case 'offline':
    case 'retiring':
      return 'red';
    default:
      return 'neutral';
  }
}

export const WorkforceView: React.FC<WorkforceViewProps> = ({
  snapshot,
  onSnapshot,
  openSpawnOnMount = false,
  onSpawnModalOpened,
}) => {
  const [spawnOpen, setSpawnOpen] = useState(openSpawnOnMount);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'controls' | 'log'>('controls');
  const [inspectorLogKind, setInspectorLogKind] = useState<AgentLogKind | ''>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (openSpawnOnMount) {
      setSpawnOpen(true);
      onSpawnModalOpened?.();
    }
  }, [openSpawnOnMount, onSpawnModalOpened]);

  // Spawn modal state
  const [name, setName] = useState('');
  const [role, setRole] = useState<AgentRole>('developer');
  const [assignedModelId, setAssignedModelId] = useState('');
  const [initialStatus, setInitialStatus] = useState<AgentStatus>('idle');
  const [initialAction, setInitialAction] = useState('Awaiting objective assignment');
  const [spawnError, setSpawnError] = useState<string | null>(null);

  const selectedAgent = snapshot.agents.find((a) => a.id === selectedId) ?? null;
  const enabledModels = snapshot.models.filter((m) => m.enabled && isModelEligibleForRole(m, 'developer'));
  const selectedSpawnModel = assignedModelId
    ? snapshot.models.find((m) => m.id === assignedModelId)
    : null;
  const spawnCliCommand = [
    'agentic spawn',
    `--role ${role}`,
    `--name "${name.trim() || 'worker-1'}"`,
    selectedSpawnModel ? `--model ${selectedSpawnModel.modelId}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const filtered = snapshot.agents.filter((a) =>
    statusFilter === 'all' ? true : a.status === statusFilter,
  );

  const handleSpawn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSpawnError(null);
    if (!name.trim()) {
      setSpawnError('Agent name is required.');
      return;
    }
    try {
      const res = await api.createAgent({
        name: name.trim(),
        role,
        assignedModelId: assignedModelId || null,
        status: initialStatus,
        initialAction: initialAction.trim() || 'Awaiting objective assignment',
      });
      onSnapshot(res.snapshot);
      setSpawnOpen(false);
      setName('');
      setRole('developer');
      setAssignedModelId('');
      setInitialStatus('idle');
      setInitialAction('Awaiting objective assignment');
    } catch (err) {
      setSpawnError(err instanceof Error ? err.message : 'Failed to spawn agent.');
    }
  };

  const handleUpdateAgent = async (
    agent: AgentInstance,
    patch: Parameters<typeof api.updateAgent>[1],
  ) => {
    setError(null);
    try {
      const res = await api.updateAgent(agent.id, patch);
      onSnapshot(res.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update agent.');
    }
  };

  const handleDeleteAgent = async (agent: AgentInstance) => {
    setError(null);
    try {
      const res = await api.deleteAgent(agent.id);
      onSnapshot(res.snapshot);
      if (selectedId === agent.id) setSelectedId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove agent.');
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Autonomous workforce"
        description={`Spawn agents here or from the terminal. Each instance keeps an isolated context namespace and task history. (${snapshot.agents.filter((a) => a.status !== 'offline' && a.status !== 'retiring').length}/${snapshot.settings.runtime.maxConcurrentAgents} slots active)`}
        action={
          <Button variant="primary" size="sm" onClick={() => setSpawnOpen(true)}>
            <Plus className="w-4 h-4" />
            Spawn agent
          </Button>
        }
      />

      <CliSnippet label="Or in terminal" command='agentic spawn --role developer --name "worker-1"' />

      {error && (
        <div className="px-4 py-2.5 bg-[#2A1417] border border-[#59242B] rounded-md text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {snapshot.agents.length > 0 && (
        <div className="flex items-center gap-1 flex-wrap">
          {['all', ...ALL_AGENT_STATUSES.map((s) => s.id)].map((st) => {
            const count =
              st === 'all'
                ? snapshot.agents.length
                : snapshot.agents.filter((a) => a.status === st).length;
            if (st !== 'all' && count === 0) return null;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs rounded-md border transition-colors capitalize cursor-pointer ${
                  statusFilter === st
                    ? 'bg-accent/15 border-accent/60 text-ink-primary'
                    : 'bg-transparent border-border-subtle text-ink-secondary hover:text-ink-primary'
                }`}
              >
                {st} ({count})
              </button>
            );
          })}
        </div>
      )}

      {snapshot.agents.length === 0 ? (
        <EmptyState
          title="No autonomous agents registered"
          description="Agentic does not populate fictional running workers. Spawn an independent agent instance to assign roles, models, and tasks."
          action={
            <Button variant="primary" size="sm" onClick={() => setSpawnOpen(true)}>
              <Plus className="w-4 h-4" />
              Spawn first agent
            </Button>
          }
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-xs text-ink-muted">
                  <th className="py-2.5 px-4 font-medium">Agent / ID</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-4 font-medium">Assigned model</th>
                  <th className="py-2.5 px-4 font-medium">Current task</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Tokens</th>
                  <th className="py-2.5 px-4 font-medium text-right">Duration</th>
                  <th className="py-2.5 px-4 font-medium text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle text-xs">
                {filtered.map((agent) => {
                  const model = agent.assignedModelId
                    ? snapshot.models.find((m) => m.id === agent.assignedModelId)
                    : null;
                  const task = agent.currentTaskId
                    ? snapshot.tasks.find((t) => t.id === agent.currentTaskId)
                    : null;
                  const elapsed =
                    agent.status === 'offline' || agent.status === 'retiring'
                      ? agent.executionDurationMs
                      : Math.max(0, Date.now() - new Date(agent.startedAt).getTime());
                  return (
                    <tr key={agent.id} className="hover:bg-panel-hover">
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => setSelectedId(agent.id)}
                          className="text-left cursor-pointer group"
                        >
                          <div className="font-medium text-ink-primary group-hover:text-accent-hover">
                            {agent.name}
                          </div>
                          <div className="font-mono text-[11px] text-ink-muted">{agent.id}</div>
                        </button>
                      </td>
                      <td className="py-3 px-4 text-ink-secondary capitalize">{agent.role}</td>
                      <td className="py-3 px-4 text-ink-secondary">
                        {model ? model.displayName : 'Unassigned'}
                      </td>
                      <td className="py-3 px-4 text-ink-secondary max-w-[200px] truncate">
                        {task ? task.title : agent.lastAction}
                      </td>
                      <td className="py-3 px-4">
                        <StatusLabel
                          label={agent.paused ? `${agent.status} (paused)` : agent.status}
                          tone={agent.paused ? 'amber' : statusTone(agent.status)}
                        />
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-ink-primary">
                        {formatTokens(agent.inputTokens + agent.outputTokens)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-ink-secondary">
                        {formatDuration(elapsed)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button variant="ghost" size="sm" onClick={() => setSelectedId(agent.id)}>
                            Inspect
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={agent.paused ? `Resume ${agent.name}` : `Pause ${agent.name}`}
                            onClick={() => handleUpdateAgent(agent, { paused: !agent.paused })}
                          >
                            {agent.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                          </Button>
                          {agent.status !== 'offline' && agent.status !== 'retiring' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Retire ${agent.name}`}
                              onClick={() => handleUpdateAgent(agent, { status: 'retiring' })}
                            >
                              <Power className="w-3.5 h-3.5" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* Spawn modal */}
      <Modal
        open={spawnOpen}
        title="Spawn agent instance"
        description="Create an independent worker with an isolated context namespace."
        onClose={() => setSpawnOpen(false)}
      >
        <form onSubmit={handleSpawn} className="space-y-4">
          <Field label="Agent name" htmlFor="agt-name">
            <input
              id="agt-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Auth Engineer 1"
              className={inputClass}
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Role" htmlFor="agt-role">
              <Select
                id="agt-role"
                value={role}
                onChange={(next) => setRole(next as AgentRole)}
                options={ALL_AGENT_ROLES.map((r) => ({ value: r.id, label: r.label }))}
              />
            </Field>
            <Field label="Initial status" htmlFor="agt-status">
              <Select
                id="agt-status"
                value={initialStatus}
                onChange={(next) => setInitialStatus(next as AgentStatus)}
                options={ALL_AGENT_STATUSES.map((s) => ({ value: s.id, label: s.label }))}
              />
            </Field>
          </div>
          <Field
            label="Assigned model"
            htmlFor="agt-model"
            hint={
              enabledModels.length === 0
                ? 'No models enabled yet. You can leave unassigned and bind a model later.'
                : 'Multiple agents may share a model and credential with separate contexts.'
            }
          >
            <Select
              id="agt-model"
              value={assignedModelId}
              onChange={setAssignedModelId}
              options={[
                { value: '', label: 'Unassigned' },
                ...enabledModels.map((m) => ({
                  value: m.id,
                  label: `${m.displayName} (${m.provider})`,
                })),
              ]}
            />
          </Field>
          <Field label="Initial activity note" htmlFor="agt-action">
            <input
              id="agt-action"
              type="text"
              value={initialAction}
              onChange={(e) => setInitialAction(e.target.value)}
              className={inputClass}
            />
          </Field>
          <CliSnippet label="CLI" command={spawnCliCommand} />
          {spawnError && (
            <div className="text-xs text-[#FCA5A5] bg-[#2A1417] border border-[#59242B] rounded-md px-3 py-2">
              {spawnError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setSpawnOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Spawn agent
            </Button>
          </div>
        </form>
      </Modal>

      {/* Inspector drawer */}
      <Drawer
        open={Boolean(selectedAgent)}
        title={selectedAgent?.name ?? 'Agent inspector'}
        subtitle={selectedAgent ? `${selectedAgent.id} · ${selectedAgent.contextNamespace}` : undefined}
        onClose={() => setSelectedId(null)}
      >
        {selectedAgent && (() => {
          const agentLogs = filterAgentLogs(snapshot.agentLogs, {
            agentId: selectedAgent.id,
            kind: inspectorLogKind,
            order: 'desc',
          });
          const totalAgentLogCount = snapshot.agentLogs.filter((l) => l.agentId === selectedAgent.id).length;

          return (
            <div className="space-y-5">
              <div className="flex items-center gap-1 border-b border-border-subtle pb-3">
                <button
                  type="button"
                  onClick={() => setInspectorTab('controls')}
                  className={`px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer ${
                    inspectorTab === 'controls'
                      ? 'bg-accent/15 border-accent/60 text-ink-primary font-medium'
                      : 'bg-transparent border-border-subtle text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Controls
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorTab('log')}
                  className={`px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer ${
                    inspectorTab === 'log'
                      ? 'bg-accent/15 border-accent/60 text-ink-primary font-medium'
                      : 'bg-transparent border-border-subtle text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Agent log ({totalAgentLogCount})
                </button>
              </div>

              {inspectorTab === 'controls' ? (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 bg-panel border border-border-subtle rounded-md">
                      <div className="text-[11px] text-ink-muted">Status</div>
                      <div className="mt-1">
                        <StatusLabel
                          label={selectedAgent.paused ? `${selectedAgent.status} (paused)` : selectedAgent.status}
                          tone={selectedAgent.paused ? 'amber' : statusTone(selectedAgent.status)}
                        />
                      </div>
                    </div>
                    <div className="p-3 bg-panel border border-border-subtle rounded-md">
                      <div className="text-[11px] text-ink-muted">Tokens used</div>
                      <div className="mt-1 text-sm font-mono tabular-nums text-ink-primary">
                        {formatTokens(selectedAgent.inputTokens + selectedAgent.outputTokens)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4 border-t border-border-subtle pt-4">
                    <Field label="Role" htmlFor="insp-role">
                      <Select
                        id="insp-role"
                        value={selectedAgent.role}
                        onChange={(next) => handleUpdateAgent(selectedAgent, { role: next as AgentRole })}
                        options={ALL_AGENT_ROLES.map((r) => ({ value: r.id, label: r.label }))}
                      />
                    </Field>
                    <Field label="Assigned model" htmlFor="insp-model">
                      <Select
                        id="insp-model"
                        value={selectedAgent.assignedModelId ?? ''}
                        onChange={(next) =>
                          handleUpdateAgent(selectedAgent, {
                            assignedModelId: next || null,
                          })
                        }
                        options={[
                          { value: '', label: 'Unassigned' },
                          ...snapshot.models.map((m) => ({
                            value: m.id,
                            label: `${m.displayName} (${m.provider})`,
                          })),
                        ]}
                      />
                    </Field>
                    <Field label="Operational status" htmlFor="insp-status">
                      <Select
                        id="insp-status"
                        value={selectedAgent.status}
                        onChange={(next) =>
                          handleUpdateAgent(selectedAgent, { status: next as AgentStatus })
                        }
                        options={ALL_AGENT_STATUSES.map((s) => ({ value: s.id, label: s.label }))}
                      />
                    </Field>
                  </div>

                  <div className="flex items-center gap-2 border-t border-border-subtle pt-4">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleUpdateAgent(selectedAgent, { paused: !selectedAgent.paused })}
                    >
                      {selectedAgent.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                      {selectedAgent.paused ? 'Resume' : 'Pause'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleUpdateAgent(selectedAgent, { status: 'retiring' })}
                      disabled={selectedAgent.status === 'retiring' || selectedAgent.status === 'offline'}
                    >
                      <Power className="w-3.5 h-3.5" />
                      Retire agent
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      className="ml-auto"
                      onClick={() => handleDeleteAgent(selectedAgent)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </Button>
                  </div>

                  <div className="border-t border-border-subtle pt-4 space-y-2.5">
                    <h4 className="text-xs font-semibold text-ink-primary">Task history</h4>
                    {selectedAgent.taskHistory.length === 0 ? (
                      <p className="text-xs text-ink-muted">No tasks have been assigned to this agent yet.</p>
                    ) : (
                      <div className="divide-y divide-border-subtle border border-border-subtle rounded-md">
                        {selectedAgent.taskHistory.map((h) => (
                          <div key={`${h.taskId}-${h.startedAt}`} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="text-ink-primary truncate">{h.title}</div>
                              <div className="text-[11px] text-ink-muted font-mono">
                                {formatTimestamp(h.startedAt, snapshot.settings.dashboard.relativeTimestamps)}
                              </div>
                            </div>
                            <StatusLabel label={h.status} tone={h.status === 'completed' ? 'green' : h.status === 'failed' ? 'red' : 'blue'} />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <CliSnippet label="Tail" command={`agentic log ${selectedAgent.id} --follow`} />
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-44">
                      <Select
                        ariaLabel="Filter agent log kind"
                        size="sm"
                        value={inspectorLogKind}
                        onChange={(val) => setInspectorLogKind(val as AgentLogKind | '')}
                        options={[
                          { value: '', label: 'All entry types' },
                          ...ALL_AGENT_LOG_KINDS.map((k) => ({ value: k.id, label: k.label })),
                        ]}
                      />
                    </div>
                    {totalAgentLogCount > 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          try {
                            const res = await api.clearAgentLogs(selectedAgent.id);
                            onSnapshot(res.snapshot);
                          } catch {
                            // ignore
                          }
                        }}
                      >
                        Clear
                      </Button>
                    )}
                  </div>

                  {agentLogs.length === 0 ? (
                    <p className="text-xs text-ink-muted py-6 text-center border border-border-subtle rounded-md">
                      No log entries recorded for this agent yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-border-subtle border border-border-subtle rounded-md">
                      {agentLogs.map((entry) => (
                        <div key={entry.id} className="p-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <StatusLabel
                              label={entry.kind}
                              tone={
                                entry.kind === 'message'
                                  ? 'blue'
                                  : entry.kind === 'thought'
                                    ? 'violet'
                                    : entry.kind === 'action'
                                      ? 'green'
                                      : entry.kind === 'tool'
                                        ? 'amber'
                                        : entry.kind === 'error'
                                          ? 'red'
                                          : 'neutral'
                              }
                            />
                            <span className="font-mono tabular-nums text-ink-muted">
                              {formatTimestampWithSeconds(entry.timestamp)}
                            </span>
                          </div>
                          <div className="text-xs text-ink-primary font-medium leading-snug">
                            {entry.summary}
                          </div>
                          {entry.content && (
                            <pre className="text-[11px] font-mono text-ink-secondary bg-canvas border border-border-subtle rounded px-2.5 py-2 whitespace-pre-wrap break-words overflow-x-auto leading-relaxed">
                              {entry.content}
                            </pre>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </Drawer>
    </div>
  );
};
