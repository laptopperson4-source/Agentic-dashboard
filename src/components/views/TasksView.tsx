import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { computeObjectiveProgress, formatTimestamp } from '../../shared/logic';
import {
  ALL_AGENT_ROLES,
  type AgentRole,
  type DashboardSnapshot,
  type TaskStatus,
} from '../../shared/types';
import { api } from '../../lib/api';
import {
  Button,
  CliSnippet,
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

interface TasksViewProps {
  snapshot: DashboardSnapshot;
  onSnapshot: (snapshot: DashboardSnapshot) => void;
}

const STATUS_OPTIONS: TaskStatus[] = ['queued', 'in-progress', 'blocked', 'completed', 'failed'];

function taskTone(status: TaskStatus): Tone {
  switch (status) {
    case 'completed':
      return 'green';
    case 'in-progress':
      return 'blue';
    case 'blocked':
      return 'amber';
    case 'failed':
      return 'red';
    default:
      return 'neutral';
  }
}

export const TasksView: React.FC<TasksViewProps> = ({ snapshot, onSnapshot }) => {
  const [filter, setFilter] = useState<'all' | TaskStatus>('all');
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Single task creation state
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskRole, setTaskRole] = useState<AgentRole | ''>('');
  const [taskAgentId, setTaskAgentId] = useState('');
  const [taskObjectiveId, setTaskObjectiveId] = useState('');
  const [taskDeps, setTaskDeps] = useState<string[]>([]);
  const [taskError, setTaskError] = useState<string | null>(null);

  const visibleTasks = snapshot.tasks.filter((t) => (filter === 'all' ? true : t.status === filter));

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    setTaskError(null);
    if (!taskTitle.trim()) {
      setTaskError('Task title is required.');
      return;
    }
    try {
      const res = await api.createTask({
        title: taskTitle.trim(),
        description: taskDesc.trim(),
        requiredRole: taskRole || null,
        assignedAgentId: taskAgentId || null,
        objectiveId: taskObjectiveId || null,
        dependsOnTaskIds: taskDeps,
      });
      onSnapshot(res.snapshot);
      setTaskModalOpen(false);
      setTaskTitle('');
      setTaskDesc('');
      setTaskRole('');
      setTaskAgentId('');
      setTaskObjectiveId('');
      setTaskDeps([]);
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : 'Failed to create task.');
    }
  };

  const handleUpdateStatus = async (taskId: string, status: TaskStatus) => {
    try {
      const res = await api.updateTask(taskId, { status });
      onSnapshot(res.snapshot);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to update task.' });
    }
  };

  const handleAssignAgent = async (taskId: string, agentId: string) => {
    try {
      const res = await api.updateTask(taskId, { assignedAgentId: agentId || null });
      onSnapshot(res.snapshot);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to assign agent.' });
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    try {
      const res = await api.deleteTask(taskId);
      onSnapshot(res.snapshot);
    } catch (err) {
      setFeedback({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to delete task.' });
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Objectives & tasks"
        description="Objectives are submitted from the terminal and appear here live. Track progress, assign agents, and manage queued tasks."
        action={
          <Button variant="secondary" size="sm" onClick={() => setTaskModalOpen(true)}>
            <Plus className="w-4 h-4" />
            Add task
          </Button>
        }
      />

      <CliSnippet label="Submit objective" command='agentic objective "Describe your goal"' />

      {feedback && (
        <div
          className={`px-4 py-2.5 rounded-md border text-xs ${
            feedback.kind === 'ok'
              ? 'bg-canvas border-border-strong text-ink-primary'
              : 'bg-[#2A1417] border-[#59242B] text-[#FCA5A5]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Active objectives */}
      {snapshot.objectives.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-ink-primary">Objectives ({snapshot.objectives.length})</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {snapshot.objectives.map((obj) => {
              const prog = computeObjectiveProgress(snapshot.tasks, obj.id);
              const pct = prog.ratio !== null ? Math.round(prog.ratio * 100) : null;
              return (
                <Panel key={obj.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-ink-primary">{obj.title}</div>
                      {obj.description && (
                        <p className="text-xs text-ink-secondary mt-0.5 line-clamp-2">{obj.description}</p>
                      )}
                    </div>
                    <StatusLabel
                      label={obj.status}
                      tone={obj.status === 'completed' ? 'green' : obj.status === 'failed' ? 'red' : 'blue'}
                    />
                  </div>
                  <div className="text-[11px] text-ink-muted flex items-center justify-between gap-2 font-mono tabular-nums">
                    <span>
                      {prog.completed}/{prog.total} tasks completed
                      {prog.blocked > 0 ? ` · ${prog.blocked} blocked` : ''}
                      {prog.failed > 0 ? ` · ${prog.failed} failed` : ''}
                    </span>
                    <span>{pct !== null ? `${pct}%` : 'No tasks'}</span>
                  </div>
                  {prog.ratio !== null && (
                    <div className="h-1.5 bg-canvas rounded-sm overflow-hidden">
                      <div
                        className="h-full bg-accent transition-transform origin-left"
                        style={{ transform: `scaleX(${prog.ratio})` }}
                      />
                    </div>
                  )}
                  <div className="text-[11px] text-ink-muted">
                    {obj.decompositionMode === 'provider-decomposed' ? 'Model-decomposed' : 'Manual breakdown'}
                    {' · '}
                    {formatTimestamp(obj.createdAt, snapshot.settings.dashboard.relativeTimestamps)}
                  </div>
                </Panel>
              );
            })}
          </div>
        </div>
      )}

      {/* Status filter tabs */}
      <div className="flex items-center gap-1 flex-wrap">
        {(['all', ...STATUS_OPTIONS] as const).map((status) => {
          const count =
            status === 'all'
              ? snapshot.tasks.length
              : snapshot.tasks.filter((t) => t.status === status).length;
          return (
            <button
              key={status}
              type="button"
              onClick={() => setFilter(status)}
              className={`px-2.5 py-1 text-xs rounded-md border transition-colors capitalize cursor-pointer ${
                filter === status
                  ? 'bg-accent/15 border-accent/60 text-ink-primary'
                  : 'bg-transparent border-border-subtle text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {status.replace('-', ' ')} ({count})
            </button>
          );
        })}
      </div>

      {/* Tasks table */}
      {visibleTasks.length === 0 ? (
        <EmptyState
          title={snapshot.tasks.length === 0 ? 'No tasks queued' : 'No tasks match this filter'}
          description="Submit an objective from your terminal to decompose work into tasks, or add an individual task here."
          action={
            <Button variant="secondary" size="sm" onClick={() => setTaskModalOpen(true)}>
              <Plus className="w-4 h-4" />
              Add task
            </Button>
          }
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border-subtle text-xs text-ink-muted">
                  <th className="py-2.5 px-4 font-medium">Task</th>
                  <th className="py-2.5 px-4 font-medium">Role</th>
                  <th className="py-2.5 px-4 font-medium">Dependencies</th>
                  <th className="py-2.5 px-4 font-medium">Assigned agent</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle text-xs">
                {visibleTasks.map((task) => {
                  const objective = task.objectiveId
                    ? snapshot.objectives.find((o) => o.id === task.objectiveId)
                    : null;
                  return (
                    <tr key={task.id} className="hover:bg-panel-hover align-top">
                      <td className="py-3 px-4 max-w-md">
                        <div className="font-medium text-ink-primary">{task.title}</div>
                        {task.description && (
                          <div className="text-[11px] text-ink-secondary mt-0.5 line-clamp-2">
                            {task.description}
                          </div>
                        )}
                        <div className="text-[11px] text-ink-muted font-mono mt-0.5">
                          {task.id}
                          {objective ? ` · ${objective.title}` : ''}
                        </div>
                        {task.dispatchReason && task.status === 'queued' && (
                          <div className="text-[11px] text-amber-300 mt-1">Waiting: {task.dispatchReason}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-ink-secondary capitalize">
                        {task.requiredRole ?? 'Any'}
                      </td>
                      <td className="py-3 px-4 text-ink-secondary font-mono text-[11px]">
                        {task.dependsOnTaskIds.length > 0 ? task.dependsOnTaskIds.join(', ') : 'None'}
                      </td>
                      <td className="py-3 px-4 min-w-[160px]">
                        <Select
                          ariaLabel={`Assign agent to ${task.title}`}
                          size="sm"
                          value={task.assignedAgentId ?? ''}
                          onChange={(val) => handleAssignAgent(task.id, val)}
                          menuMinWidth={190}
                          options={[
                            { value: '', label: 'Unassigned' },
                            ...snapshot.agents.map((a) => ({
                              value: a.id,
                              label: `${a.name} (${a.role})`,
                            })),
                          ]}
                        />
                      </td>
                      <td className="py-3 px-4 min-w-[180px]">
                        <div className="flex items-center gap-2.5">
                          <StatusLabel label={task.status} tone={taskTone(task.status)} />
                          <div className="w-28">
                            <Select
                              ariaLabel={`Status for ${task.title}`}
                              size="xs"
                              value={task.status}
                              onChange={(val) => handleUpdateStatus(task.id, val as TaskStatus)}
                              options={STATUS_OPTIONS.map((s) => ({ value: s, label: s }))}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Delete ${task.title}`}
                          onClick={() => handleDeleteTask(task.id)}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-ink-muted hover:text-[#F87171]" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}


      {/* Add single task Modal */}
      <Modal
        open={taskModalOpen}
        title="Add task"
        onClose={() => setTaskModalOpen(false)}
      >
        <form onSubmit={handleCreateTask} className="space-y-4">
          <Field label="Task title" htmlFor="tsk-title">
            <input
              id="tsk-title"
              type="text"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Description" htmlFor="tsk-desc">
            <textarea
              id="tsk-desc"
              rows={3}
              value={taskDesc}
              onChange={(e) => setTaskDesc(e.target.value)}
              className={inputClass}
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Objective" htmlFor="tsk-obj">
              <Select
                id="tsk-obj"
                value={taskObjectiveId}
                onChange={setTaskObjectiveId}
                options={[
                  { value: '', label: 'Standalone task' },
                  ...snapshot.objectives.map((o) => ({ value: o.id, label: o.title })),
                ]}
              />
            </Field>
            <Field label="Required role" htmlFor="tsk-role">
              <Select
                id="tsk-role"
                value={taskRole}
                onChange={(val) => setTaskRole(val as AgentRole | '')}
                options={[
                  { value: '', label: 'Any role' },
                  ...ALL_AGENT_ROLES.map((r) => ({ value: r.id, label: r.label })),
                ]}
              />
            </Field>
          </div>
          <Field label="Assign agent" htmlFor="tsk-agent">
            <Select
              id="tsk-agent"
              value={taskAgentId}
              onChange={setTaskAgentId}
              options={[
                { value: '', label: 'Unassigned' },
                ...snapshot.agents.map((a) => ({
                  value: a.id,
                  label: `${a.name} (${a.role})`,
                })),
              ]}
            />
          </Field>
          {snapshot.tasks.length > 0 && (
            <Field label="Depends on">
              <div className="max-h-32 overflow-y-auto space-y-1.5 border border-border-subtle rounded-md p-2.5 bg-canvas">
                {snapshot.tasks.slice(0, 20).map((t) => (
                  <label key={t.id} className="flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
                    <input
                      type="checkbox"
                      checked={taskDeps.includes(t.id)}
                      onChange={() =>
                        setTaskDeps((prev) =>
                          prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id],
                        )
                      }
                      className="accent-accent"
                    />
                    <span className="truncate">{t.title}</span>
                  </label>
                ))}
              </div>
            </Field>
          )}
          {taskError && (
            <div className="text-xs text-[#FCA5A5] bg-[#2A1417] border border-[#59242B] rounded-md px-3 py-2">
              {taskError}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => setTaskModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm">
              Queue task
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
