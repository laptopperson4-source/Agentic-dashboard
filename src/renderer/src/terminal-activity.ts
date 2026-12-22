import type { Terminal } from '@xterm/xterm';

export type AgentActivitySnapshot = {
  pendingApprovals?: Array<{ id: string; summary: string; target?: string; reason?: string; agentName?: string; status: string }>;
  agents?: Array<{ id: string; name: string; role?: string; status: string; assignedModelId?: string | null; inputTokens?: number; outputTokens?: number; executionDurationMs?: number; startedAt?: string; lastActivityAt?: string; lastAction?: string; currentTaskId?: string | null; taskHistory?: Array<{ taskId: string; title: string; startedAt: string; endedAt?: string | null; status: string }> }>;
  models?: Array<{ id: string; displayName: string; modelId: string; provider: string }>;
  tasks?: Array<{ id: string; title: string; status: string; assignedAgentId?: string | null; createdAt?: string; updatedAt?: string; dispatchReason?: string | null; attemptCount?: number; maxAttempts?: number; lastError?: string | null }>;
  agentLogs?: Array<{ id: string; agentId: string; taskId?: string | null; kind: string; summary: string; content?: string | null; metadata?: Record<string, string | number | boolean | null> | null }>;
  agentMessages?: Array<{ id: string; objectiveId?: string | null; fromAgentId: string; kind: string; content: string }>;
  activity?: Array<{ id: string; type: string; summary: string; detail?: string | null }>;
};

let activityInitialized = false;
let lastAgentSnapshot: AgentActivitySnapshot | null = null;
const seenLogIds = new Set<string>();
const seenMessageIds = new Set<string>();
const seenApprovalIds = new Set<string>();
const seenActivityIds = new Set<string>();
const lastAgentStates = new Map<string, string>();
const lastAgentTaskIds = new Map<string, string>();
const lastTaskStates = new Map<string, string>();

export function getLastAgentSnapshot(): AgentActivitySnapshot | null {
  return lastAgentSnapshot;
}

function formatElapsed(startedAt?: string, endedAt?: string | null): string {
  if (!startedAt) return 'elapsed unavailable';
  const end = endedAt ? Date.parse(endedAt) : Date.now();
  const elapsed = Math.max(0, end - Date.parse(startedAt));
  if (!Number.isFinite(elapsed)) return 'elapsed unavailable';
  const seconds = Math.floor(elapsed / 1000);
  return seconds >= 3600
    ? Math.floor(seconds / 3600) + 'h ' + Math.floor((seconds % 3600) / 60) + 'm'
    : seconds >= 60 ? Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's' : seconds + 's';
}

function cleanDialogue(value: string, maxLength = 116): string {
  const clean = value.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean.length > maxLength ? clean.slice(0, maxLength - 1) + '\u2026' : clean;
}

export function consumeAgentActivity(
  value: unknown,
  terminal: Terminal,
  onSnapshot?: (snapshot: AgentActivitySnapshot) => void,
): void {
  if (!value || typeof value !== 'object') return;
  const snapshot = value as AgentActivitySnapshot;
  lastAgentSnapshot = snapshot;
  onSnapshot?.(snapshot);
  const agents = Array.isArray(snapshot.agents) ? snapshot.agents : [];
  const models = Array.isArray(snapshot.models) ? snapshot.models : [];
  const modelById = new Map(models.map((model) => [model.id, model.displayName + ' (' + model.modelId + ')']));
  const byId = new Map(agents.map((agent) => [agent.id, agent.name]));
  const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const logs = Array.isArray(snapshot.agentLogs) ? snapshot.agentLogs : [];
  const messages = Array.isArray(snapshot.agentMessages) ? snapshot.agentMessages : [];
  const approvals = Array.isArray(snapshot.pendingApprovals) ? snapshot.pendingApprovals : [];
  const activities = Array.isArray(snapshot.activity) ? snapshot.activity : [];
  if (!activityInitialized) {
    for (const log of logs) seenLogIds.add(log.id);
    for (const message of messages) seenMessageIds.add(message.id);
    for (const approval of approvals) seenApprovalIds.add(approval.id);
    for (const activity of activities) seenActivityIds.add(activity.id);
    for (const agent of agents) {
      lastAgentStates.set(agent.id, agent.status);
      if (agent.currentTaskId) lastAgentTaskIds.set(agent.id, agent.currentTaskId);
    }
    for (const task of tasks) lastTaskStates.set(task.id, task.status);
    activityInitialized = true;
    return;
  }
  const freshLogs = logs.filter((log) => !seenLogIds.has(log.id));
  const freshMessages = messages.filter((message) => !seenMessageIds.has(message.id));
  const freshApprovals = approvals.filter((approval) => approval.status === 'pending' && !seenApprovalIds.has(approval.id));
  const freshActivities = activities.filter((activity) => !seenActivityIds.has(activity.id));
  for (const log of logs) seenLogIds.add(log.id);
  for (const message of messages) seenMessageIds.add(message.id);
  for (const approval of approvals) seenApprovalIds.add(approval.id);
  for (const activity of freshActivities) {
    if (activity.summary.startsWith('Artifact written: ')) {
      terminal.writeln('\x1b[38;2;245;166;35m[ARTIFACT] ' + cleanDialogue(activity.summary, 220) + '\x1b[0m');
    }
  }
  for (const agent of agents) {
    const previous = lastAgentStates.get(agent.id);
    if (previous !== undefined && previous !== agent.status) {
      const taskId = agent.currentTaskId ?? lastAgentTaskIds.get(agent.id);
      const currentTask = agent.taskHistory?.find((item) => item.taskId === taskId);
      const model = agent.assignedModelId ? modelById.get(agent.assignedModelId) : undefined;
      terminal.writeln('\x1b[38;2;66;201;245m[AGENT] ' + agent.name + ' \u00b7 ' + previous + ' \u2192 ' + agent.status
        + (model ? ' \u00b7 ' + model : '') + (currentTask ? ' \u00b7 ' + currentTask.title + ' \u00b7 ' + formatElapsed(currentTask.startedAt, currentTask.endedAt) : '') + '\x1b[0m');
    }
    if (agent.currentTaskId) lastAgentTaskIds.set(agent.id, agent.currentTaskId);
    lastAgentStates.set(agent.id, agent.status);
  }
  for (const task of tasks) {
    const previous = lastTaskStates.get(task.id);
    if (previous !== undefined && previous !== task.status) {
      const taskAgent = task.assignedAgentId ? agents.find((item) => item.id === task.assignedAgentId) : undefined;
      const taskHistory = taskAgent?.taskHistory?.find((item) => item.taskId === task.id);
      terminal.writeln('\x1b[38;2;137;148;163m[TASK] ' + task.title + ' \u00b7 ' + previous + ' \u2192 ' + task.status
        + (taskHistory ? ' \u00b7 ' + formatElapsed(taskHistory.startedAt, taskHistory.endedAt) : '')
        + (task.attemptCount ? ' \u00b7 attempt ' + task.attemptCount + '/' + (task.maxAttempts ?? '?') : '')
        + (task.dispatchReason ? ' \u00b7 waiting: ' + cleanDialogue(task.dispatchReason) : '') + '\x1b[0m');
    }
    lastTaskStates.set(task.id, task.status);
  }
  for (const log of freshLogs) {
    if (log.kind === 'thought') continue;
    const agent = agents.find((item) => item.id === log.agentId);
    const actor = byId.get(log.agentId) ?? 'Agent';
    const model = agent?.assignedModelId ? modelById.get(agent.assignedModelId) : undefined;
    const task = log.taskId ? taskById.get(log.taskId) : undefined;
    const currentTask = agent?.taskHistory?.find((item) => item.taskId === log.taskId);
    const meta = [agent?.role, model, currentTask ? formatElapsed(currentTask.startedAt, currentTask.endedAt) : undefined].filter(Boolean).join(' \u00b7 ');
    if (log.summary === 'Context updated from chat') {
      terminal.writeln('\x1b[38;2;245;166;35m\u21b3 Context updated from chat \u00b7 ' + actor + '\x1b[0m');
    } else if (log.kind === 'tool') {
      terminal.writeln('\x1b[38;2;66;201;245m\u250c\u2500 ' + cleanDialogue(log.summary, 80) + ' \u00b7 ' + actor + '\x1b[0m');
      if (log.content) terminal.writeln('\x1b[38;2;66;201;245m\u2502\x1b[0m  ' + cleanDialogue(log.content, 700));
      terminal.writeln('\x1b[38;2;66;201;245m\u2514\u2500\x1b[0m');
    } else {
      const colour = log.kind === 'error' ? '255;92;103' : log.kind === 'thought' ? '245;166;35' : '137;148;163';
      terminal.writeln('\x1b[38;2;' + colour + 'm\u00b7 [' + actor + '] [' + log.kind + '] ' + cleanDialogue(log.summary) + (meta ? ' \u00b7 ' + cleanDialogue(meta) : '') + '\x1b[0m');
      if (log.kind === 'error' && log.content) terminal.writeln('  ' + cleanDialogue(log.content, 700));
      if (task?.dispatchReason) terminal.writeln('  Waiting: ' + cleanDialogue(task.dispatchReason));
    }
  }
  for (const approval of freshApprovals) {
    terminal.write('\x07');
    terminal.writeln('\x1b[38;2;245;166;35m\u250c\u2500 Allow: ' + cleanDialogue(approval.summary, 72) + '\x1b[0m');
    terminal.writeln('\x1b[38;2;245;166;35m\u2502\x1b[0m  id ' + approval.id + (approval.agentName ? ' \u00b7 ' + approval.agentName : ''));
    terminal.writeln('\x1b[38;2;245;166;35m\u2502\x1b[0m  /approve ' + approval.id + '   /deny ' + approval.id);
    terminal.writeln('\x1b[38;2;245;166;35m\u2514\u2500\x1b[0m');
  }
  for (const message of freshMessages) {
    if (message.fromAgentId === 'terminal:user' || message.objectiveId?.startsWith('terminal:')) continue;
    if (['result', 'answer', 'finding', 'question', 'delegation', 'status'].includes(message.kind)) {
      terminal.writeln('\x1b[38;2;245;166;35m[' + (byId.get(message.fromAgentId) ?? 'AGENT').toUpperCase() + ' \u00b7 ' + message.kind.toUpperCase() + '] ' + cleanDialogue(message.content) + '\x1b[0m');
    }
  }
}
