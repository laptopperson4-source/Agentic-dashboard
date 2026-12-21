import React, { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  filterActivityEvents,
  filterAgentLogs,
  formatTimestamp,
  formatTimestampWithSeconds,
} from '../../shared/logic';
import {
  ALL_AGENT_LOG_KINDS,
  PROVIDER_CATALOG,
  type ActivityEventType,
  type AgentLogKind,
  type DashboardSnapshot,
  type ProviderKind,
} from '../../shared/types';
import { api } from '../../lib/api';
import {
  Button,
  CliSnippet,
  EmptyState,
  inputClass,
  Panel,
  SectionHeading,
  Select,
  StatusLabel,
  type Tone,
} from '../ui/Primitives';

interface ActivityViewProps {
  snapshot: DashboardSnapshot;
  onSnapshot: (snapshot: DashboardSnapshot) => void;
}

const EVENT_TYPES: ActivityEventType[] = [
  'agent.created',
  'agent.retired',
  'agent.updated',
  'agent.logged',
  'model.assigned',
  'model.fallback',
  'model.discovered',
  'model.updated',
  'task.created',
  'task.started',
  'task.updated',
  'task.completed',
  'task.failed',
  'objective.created',
  'credential.created',
  'credential.updated',
  'credential.verified',
  'credential.deleted',
  'provider.error',
  'provider.rate-limit',
  'runtime.recovery',
  'config.updated',
  'pricing.updated',
  'onboarding.completed',
];

function agentLogTone(kind: AgentLogKind): Tone {
  switch (kind) {
    case 'message':
      return 'blue';
    case 'thought':
      return 'violet';
    case 'action':
      return 'green';
    case 'tool':
      return 'amber';
    case 'error':
      return 'red';
    default:
      return 'neutral';
  }
}

export const ActivityView: React.FC<ActivityViewProps> = ({ snapshot, onSnapshot }) => {
  const [tab, setTab] = useState<'agent-log' | 'system'>('agent-log');

  // System events filters
  const [search, setSearch] = useState('');
  const [agentId, setAgentId] = useState('');
  const [provider, setProvider] = useState<ProviderKind | ''>('');
  const [modelId, setModelId] = useState('');
  const [taskId, setTaskId] = useState('');
  const [type, setType] = useState<ActivityEventType | ''>('');

  // Agent log filters
  const [logSearch, setLogSearch] = useState('');
  const [logAgentId, setLogAgentId] = useState('');
  const [logKind, setLogKind] = useState<AgentLogKind | ''>('');
  const [logOrder, setLogOrder] = useState<'desc' | 'asc'>('desc');

  const uniqueModels = useMemo(
    () => Array.from(new Set(snapshot.activity.map((e) => e.modelId).filter((x): x is string => Boolean(x)))),
    [snapshot.activity],
  );

  const agentNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of snapshot.agents) {
      map.set(a.id, a.name);
    }
    return map;
  }, [snapshot.agents]);

  const filteredEvents = useMemo(
    () =>
      filterActivityEvents(snapshot.activity, {
        search,
        agentId: agentId || undefined,
        provider,
        modelId: modelId || undefined,
        taskId: taskId || undefined,
        type,
      }),
    [snapshot.activity, search, agentId, provider, modelId, taskId, type],
  );

  const filteredAgentLogs = useMemo(
    () =>
      filterAgentLogs(snapshot.agentLogs, {
        agentId: logAgentId || undefined,
        kind: logKind,
        search: logSearch,
        order: logOrder,
      }),
    [snapshot.agentLogs, logAgentId, logKind, logSearch, logOrder],
  );

  const handleClearSystem = async () => {
    try {
      const res = await api.clearActivity();
      onSnapshot(res.snapshot);
    } catch {
      // ignore
    }
  };

  const handleClearAgentLogs = async () => {
    try {
      const res = logAgentId
        ? await api.clearAgentLogs(logAgentId)
        : await api.clearAllAgentLogs();
      onSnapshot(res.snapshot);
    } catch {
      // ignore
    }
  };

  const logCliCommand = logAgentId ? `agentic log ${logAgentId} --follow` : 'agentic log --follow';

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Activity & agent log"
        description={
          tab === 'agent-log'
            ? 'Timestamped transcript of everything each agent did, said, thought, and executed.'
            : 'Chronological audit log across agents, providers, models, tasks, and runtime configuration.'
        }
        action={
          tab === 'agent-log' ? (
            snapshot.agentLogs.length > 0 ? (
              <Button variant="ghost" size="sm" onClick={handleClearAgentLogs}>
                <Trash2 className="w-3.5 h-3.5" />
                {logAgentId ? 'Clear agent log' : 'Clear all logs'}
              </Button>
            ) : undefined
          ) : snapshot.activity.length > 0 ? (
            <Button variant="ghost" size="sm" onClick={handleClearSystem}>
              <Trash2 className="w-3.5 h-3.5" />
              Clear events
            </Button>
          ) : undefined
        }
      />

      {/* Mode switcher */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('agent-log')}
            className={`px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer ${
              tab === 'agent-log'
                ? 'bg-accent/15 border-accent/60 text-ink-primary font-medium'
                : 'bg-transparent border-border-subtle text-ink-secondary hover:text-ink-primary'
            }`}
          >
            Agent log ({snapshot.agentLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('system')}
            className={`px-3 py-1.5 text-xs rounded-md border transition-colors cursor-pointer ${
              tab === 'system'
                ? 'bg-accent/15 border-accent/60 text-ink-primary font-medium'
                : 'bg-transparent border-border-subtle text-ink-secondary hover:text-ink-primary'
            }`}
          >
            System events ({snapshot.activity.length})
          </button>
        </div>
      </div>

      {tab === 'agent-log' ? (
        <div className="space-y-4">
          <CliSnippet label="Stream live" command={logCliCommand} />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <input
              type="search"
              aria-label="Search agent log"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Search messages, thoughts, actions..."
              className={`${inputClass} lg:col-span-2`}
            />
            <Select
              ariaLabel="Filter log by agent"
              value={logAgentId}
              onChange={setLogAgentId}
              options={[
                { value: '', label: 'All agents' },
                ...snapshot.agents.map((a) => ({ value: a.id, label: `${a.name} (${a.role})` })),
              ]}
            />
            <Select
              ariaLabel="Filter log by entry kind"
              value={logKind}
              onChange={(val) => setLogKind(val as AgentLogKind | '')}
              options={[
                { value: '', label: 'All entry types' },
                ...ALL_AGENT_LOG_KINDS.map((k) => ({ value: k.id, label: k.label })),
              ]}
            />
            <Select
              ariaLabel="Sort agent log order"
              value={logOrder}
              onChange={(val) => setLogOrder(val as 'desc' | 'asc')}
              options={[
                { value: 'desc', label: 'Newest first' },
                { value: 'asc', label: 'Oldest first' },
              ]}
            />
          </div>

          {filteredAgentLogs.length === 0 ? (
            <EmptyState
              title={snapshot.agentLogs.length === 0 ? 'No agent log entries yet' : 'No matching agent log entries'}
              description="Everything an agent does and says—messages, thoughts, tool calls, outputs, errors, and lifecycle events—is recorded here with exact timestamps."
            />
          ) : (
            <Panel className="overflow-hidden">
              <div className="divide-y divide-border-subtle">
                {filteredAgentLogs.map((entry) => {
                  const agentName = agentNameById.get(entry.agentId) ?? entry.agentId;
                  return (
                    <div key={entry.id} className="px-4 py-3.5 hover:bg-panel-hover space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="font-mono text-[11px] tabular-nums text-ink-muted whitespace-nowrap">
                            {formatTimestampWithSeconds(entry.timestamp)}
                          </span>
                          <StatusLabel label={entry.kind} tone={agentLogTone(entry.kind)} />
                          <span className="font-medium text-ink-primary truncate">{agentName}</span>
                          {entry.taskId && (
                            <span className="font-mono text-[11px] text-ink-muted truncate">{entry.taskId}</span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-ink-muted">{entry.agentId}</span>
                      </div>
                      <div className="text-sm text-ink-primary leading-snug">{entry.summary}</div>
                      {entry.content && (
                        <pre className="text-xs font-mono text-ink-secondary bg-canvas border border-border-subtle rounded-md px-3 py-2 whitespace-pre-wrap break-words overflow-x-auto leading-relaxed">
                          {entry.content}
                        </pre>
                      )}
                      {entry.metadata && Object.keys(entry.metadata).length > 0 && (
                        <div className="text-[11px] font-mono text-ink-muted">
                          {Object.entries(entry.metadata)
                            .map(([k, v]) => `${k}=${String(v)}`)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Panel>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <input
              type="search"
              aria-label="Search activity"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search events..."
              className={`${inputClass} lg:col-span-2`}
            />
            <Select
              ariaLabel="Filter by event type"
              value={type}
              onChange={(next) => setType(next as ActivityEventType | '')}
              options={[
                { value: '', label: 'All event types' },
                ...EVENT_TYPES.map((t) => ({ value: t, label: t })),
              ]}
            />
            <Select
              ariaLabel="Filter by provider"
              value={provider}
              onChange={(next) => setProvider(next as ProviderKind | '')}
              options={[
                { value: '', label: 'All providers' },
                ...PROVIDER_CATALOG.map((p) => ({ value: p.kind, label: p.label })),
              ]}
            />
            <Select
              ariaLabel="Filter by agent"
              value={agentId}
              onChange={setAgentId}
              options={[
                { value: '', label: 'All agents' },
                ...snapshot.agents.map((a) => ({ value: a.id, label: a.name })),
              ]}
            />
            <Select
              ariaLabel="Filter by model or task"
              value={modelId ? `m:${modelId}` : taskId ? `t:${taskId}` : ''}
              onChange={(val) => {
                if (val.startsWith('m:')) {
                  setModelId(val.slice(2));
                  setTaskId('');
                } else if (val.startsWith('t:')) {
                  setTaskId(val.slice(2));
                  setModelId('');
                } else {
                  setModelId('');
                  setTaskId('');
                }
              }}
              options={[
                { value: '', label: 'All models / tasks' },
                ...uniqueModels.map((m) => ({ value: `m:${m}`, label: `Model: ${m}` })),
                ...snapshot.tasks.map((t) => ({ value: `t:${t.id}`, label: `Task: ${t.title}` })),
              ]}
            />
          </div>

          {filteredEvents.length === 0 ? (
            <EmptyState
              title={snapshot.activity.length === 0 ? 'No operational events yet' : 'No matching events'}
              description="Events appear here as soon as credentials are added, models discovered, agents spawned, tasks modified, or runtime settings changed."
            />
          ) : (
            <Panel className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-border-subtle text-xs text-ink-muted">
                      <th className="py-2.5 px-4 font-medium">Timestamp</th>
                      <th className="py-2.5 px-4 font-medium">Severity</th>
                      <th className="py-2.5 px-4 font-medium">Event type</th>
                      <th className="py-2.5 px-4 font-medium">Summary</th>
                      <th className="py-2.5 px-4 font-medium">Scope</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-subtle text-xs align-top">
                    {filteredEvents.map((event) => (
                      <tr key={event.id} className="hover:bg-panel-hover">
                        <td className="py-2.5 px-4 font-mono text-[11px] text-ink-muted whitespace-nowrap">
                          {formatTimestamp(event.timestamp, snapshot.settings.dashboard.relativeTimestamps)}
                        </td>
                        <td className="py-2.5 px-4">
                          <StatusLabel
                            label={event.severity}
                            tone={
                              event.severity === 'error'
                                ? 'red'
                                : event.severity === 'warning'
                                  ? 'amber'
                                  : 'blue'
                            }
                          />
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-ink-secondary whitespace-nowrap">
                          {event.type}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="text-ink-primary">{event.summary}</div>
                          {event.detail && (
                            <div className="text-[11px] text-ink-secondary mt-0.5 break-words max-w-xl">
                              {event.detail}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-ink-muted whitespace-nowrap">
                          {[event.provider, event.modelId, event.agentId, event.taskId].filter(Boolean).join(' · ') || 'System'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>
      )}
    </div>
  );
};
