import path from 'node:path';
import type { AgentInstance, AgentMessageRecord, TaskRecord, WorkspaceFileLock } from '../src/shared/types.ts';

export function normalizeWorkspaceLockPath(input: string, platform = process.platform): string | null {
  const raw = input.trim();
  if (!raw || raw.includes('\0') || path.isAbsolute(raw) || path.win32.isAbsolute(raw) || /^[A-Za-z]:/.test(raw)) return null;
  const portable = raw.replace(/\\/g, '/');
  if (portable.split('/').some((segment) => segment === '..')) return null;
  const normalized = path.posix.normalize(portable).replace(/^\.\//, '');
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) return null;
  return platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function validateTaskDependencies(
  tasks: TaskRecord[],
  objectiveId: string | null,
  taskId: string | null,
  dependencyIds: string[],
): { valid: boolean; error: string | null } {
  if (new Set(dependencyIds).size !== dependencyIds.length) {
    return { valid: false, error: 'Task dependencies cannot contain duplicates.' };
  }
  const scoped = tasks.filter((task) => task.objectiveId === objectiveId);
  const byId = new Map(scoped.map((task) => [task.id, task]));
  for (const dependencyId of dependencyIds) {
    if (dependencyId === taskId) return { valid: false, error: 'A task cannot depend on itself.' };
    if (!byId.has(dependencyId)) return { valid: false, error: 'Dependencies must reference tasks in the same objective.' };
    const visited = new Set<string>();
    const reachesCurrent = (id: string): boolean => {
      if (id === taskId) return true;
      if (visited.has(id)) return false;
      visited.add(id);
      const item = byId.get(id);
      return Boolean(item?.dependsOnTaskIds.some(reachesCurrent));
    };
    if (taskId && reachesCurrent(dependencyId)) {
      return { valid: false, error: 'Dependency would create a task cycle.' };
    }
  }
  return { valid: true, error: null };
}

export function visibleAgentMessages(
  messages: AgentMessageRecord[], objectiveId: string | null, recipientAgentId: string, limit = 30, recipientTaskId?: string | null,
): AgentMessageRecord[] {
  return messages.filter((message) => message.objectiveId === objectiveId && (
    message.fromAgentId === recipientAgentId ||
    (message.toTaskId
      ? message.toTaskId === recipientTaskId && message.toAgentId === recipientAgentId
      : !message.toAgentId || message.toAgentId === recipientAgentId)
  )).slice(0, Math.max(0, Math.min(200, limit)));
}

/** Record each receipt; unacknowledged direct messages are deliberately redelivered. */
export function markAgentMessagesDelivered(messages: AgentMessageRecord[], recipientAgentId: string, deliveredAt: string, recipientTaskId?: string | null): string[] {
  if (!recipientAgentId) return [];
  const delivered: string[] = [];
  for (const message of messages) {
    const addressed = message.toTaskId
      ? message.toTaskId === recipientTaskId && message.toAgentId === recipientAgentId
      : message.toAgentId === recipientAgentId;
    if (!addressed || message.deliveryStatus === 'acknowledged') continue;
    message.deliveryStatus = 'delivered';
    message.deliveredAt ??= deliveredAt;
    message.lastDeliveredAt = deliveredAt;
    message.deliveryAttempts = (message.deliveryAttempts ?? 0) + 1;
    delivered.push(message.id);
  }
  return delivered;
}

/** Acknowledgement requires a delivery receipt and a concrete recipient-supplied usage note. */
export function acknowledgeAgentMessage(messages: AgentMessageRecord[], messageId: string, recipientAgentId: string, acknowledgedAt: string, usageNote: string, recipientTaskId?: string | null): boolean {
  const message = messages.find((item) => item.id === messageId);
  const note = usageNote.trim();
  const correctTask = !message?.toTaskId || message.toTaskId === recipientTaskId;
  if (!message || !recipientAgentId || message.toAgentId !== recipientAgentId || !correctTask || note.length < 12) return false;
  if (message.deliveryStatus === 'acknowledged') return true;
  if (message.deliveryStatus !== 'delivered') return false;
  message.deliveryStatus = 'acknowledged';
  message.acknowledgedAt = acknowledgedAt;
  message.acknowledgementNote = note.slice(0, 1000);
  return true;
}

export function evaluateTaskDependencies(
  task: TaskRecord,
  tasks: TaskRecord[],
): { ready: boolean; blockedBy: string | null } {
  if (!task.dependsOnTaskIds.length) return { ready: true, blockedBy: null };
  const dependencies = task.dependsOnTaskIds.map((id) => tasks.find((item) => item.id === id));
  const failed = dependencies.find((dependency) => !dependency || dependency.status === 'failed' || dependency.status === 'blocked');
  if (task.runAfterFailures) {
    const allTerminal = dependencies.every((dependency) =>
      !dependency || dependency.status === 'completed' || dependency.status === 'failed' || dependency.status === 'blocked',
    );
    return { ready: allTerminal, blockedBy: null };
  }
  if (failed) {
    const title = failed?.title ?? 'missing dependency';
    return { ready: false, blockedBy: title };
  }
  return { ready: dependencies.every((dependency) => dependency?.status === 'completed'), blockedBy: null };
}

export function dependencyResultContext(tasks: TaskRecord[], task: TaskRecord, maxChars = 10000): string {
  const dependencies = task.dependsOnTaskIds
    .map((id) => tasks.find((item) => item.id === id))
    .filter((item): item is TaskRecord => Boolean(item));
  if (!dependencies.length) return 'None';
  const entries: string[] = [];
  let remaining = Math.max(0, maxChars);
  for (const item of dependencies) {
    if (remaining <= 0) break;
    const line = '- ' + item.title + ' [' + item.status + ']: ' +
      (item.result ?? item.lastError ?? 'No result recorded.').slice(0, Math.min(2000, remaining));
    entries.push(line);
    remaining -= line.length + 1;
  }
  return entries.join('\n') + (dependencies.length > entries.length ? '\n[Additional dependency results omitted to fit the context budget.]' : '');
}

export function canAcquireWorkspaceMutationLease(locks: WorkspaceFileLock[], taskId: string): boolean {
  return !locks.some((lock) => lock.taskId !== taskId);
}

export function canWriteWithWorkspaceLease(locks: WorkspaceFileLock[], taskId: string): boolean {
  return !locks.some((lock) => lock.path === '__workspace_mutation__' && lock.taskId !== taskId);
}

export function canAcquireWorkspaceLock(
  locks: WorkspaceFileLock[],
  lockPath: string,
  taskId: string,
): boolean {
  const existing = locks.find((lock) => lock.path === lockPath);
  return !existing || existing.taskId === taskId;
}

export function validatePlanDependencyIndexes(
  taskCount: number,
  taskIndex: number,
  dependencies: number[],
): string | null {
  if (new Set(dependencies).size !== dependencies.length) return 'Task dependencies cannot contain duplicates.';
  for (const dependency of dependencies) {
    if (!Number.isInteger(dependency) || dependency < 0 || dependency >= taskCount || dependency >= taskIndex) {
      return 'Task dependency indexes must point to an earlier task in the same plan.';
    }
  }
  return null;
}


export interface CoordinatorPlanEntry {
  index: number;
  title: string;
  description: string;
  requiredRole: string | null;
  dependsOnIndexes: number[];
}

export interface NormalizedCoordinatorPlanEntry extends CoordinatorPlanEntry {
  requiredRole: 'architect' | 'researcher' | 'developer' | 'reviewer' | 'tester' | 'debugger';
}

/** Remove orchestration-only steps and remap dependencies onto specialist work items. */
export function isHelperCrossCheckTitle(title: string): boolean {
  return /\bhelper\b.*\b(cross[\s-]?check|cross[\s-]?review)\b|\b(cross[\s-]?check|cross[\s-]?review)\b.*\bhelper\b/i.test(title);
}

/** Identify final synthesis/reporting work so fallback never delegates it as a specialist. */
export function isCoordinatorSynthesisTitle(title: string): boolean {
  return /^\s*synthesize objective results\s*:/i.test(title) ||
    /\b(?:final|integrated|risk)\s+(?:synthesis|report)\b/i.test(title) ||
    /\b(?:synthesis|synthesize|synthesise|synthesizing|synthesising)\b(?=.*\b(?:report(?:ing)?|results?|findings?|objective|deliverable)\b)/i.test(title);
}

export function normalizeCoordinatorPlan(items: CoordinatorPlanEntry[]): NormalizedCoordinatorPlanEntry[] {
  const specialistRoles = new Set(['architect', 'researcher', 'developer', 'reviewer', 'tester', 'debugger']);
  const retained = items.filter((item) => item.requiredRole !== 'coordinator' && item.requiredRole !== 'helper');
  const indexMap = new Map<number, number>();
  retained.forEach((item, index) => indexMap.set(item.index, index));
  return retained.map((item, index) => ({
    index,
    title: item.title.trim().slice(0, 160),
    description: item.description.trim().slice(0, 2000),
    requiredRole: specialistRoles.has(item.requiredRole ?? '')
      ? item.requiredRole as NormalizedCoordinatorPlanEntry['requiredRole']
      : 'researcher',
    dependsOnIndexes: item.dependsOnIndexes
      .map((dependency) => indexMap.get(dependency))
      .filter((dependency): dependency is number => dependency !== undefined && dependency < index),
  }));
}

export function validateCoordinatorDelegation(tasks: TaskRecord[], coordinatorTaskId: string): string | null {
  const delegated = tasks.filter((task) => task.parentTaskId === coordinatorTaskId && !isCoordinatorSynthesisTitle(task.title));
  const specialistTasks = delegated.filter((task) => task.useHelperPool !== true);
  const helperTasks = delegated.filter((task) => task.useHelperPool === true);
  if (specialistTasks.length === 0) return 'Coordinator must delegate at least one specialist task before finalizing.';
  const crossCheck = helperTasks.find((helper) =>
    specialistTasks.every((specialist) => helper.dependsOnTaskIds.includes(specialist.id)),
  );
  if (!crossCheck) {
    return specialistTasks.length >= 2
      ? 'Coordinator must delegate a Helper-pool cross-check that depends on every specialist workstream before finalizing.'
      : 'Coordinator must delegate a Helper-pool cross-check that depends on the specialist result before finalizing.';
  }
  return null;
}

export function getDispatchWaitReason(input: {
  dependencyPending?: boolean; eligibleModelCount: number; credentialedModelCount: number; coolingModelCount?: number; credentialBusyCount?: number;
  capacityAvailable: boolean; agentAvailable: boolean; autoSpawn: boolean;
}): string | null {
  if (input.dependencyPending) return 'Waiting for one or more task dependencies to reach a terminal state.';
  if (input.eligibleModelCount === 0) return 'No compatible chat model is available for this agent role. Enable or discover a general-text model.';
  if (input.credentialedModelCount === 0) return 'Compatible chat models exist, but none has an enabled credential with a usable secret.';
  if ((input.coolingModelCount ?? 0) >= input.credentialedModelCount && input.credentialedModelCount > 0) return 'All compatible models are temporarily cooling down after provider failures or rate limits.';
  if ((input.credentialBusyCount ?? 0) >= input.credentialedModelCount && input.credentialedModelCount > 0) return 'Waiting for active requests using the available provider credentials to finish; requests are serialized to reduce rate-limit bursts.';
  if (!input.capacityAvailable) return 'All compatible models are at their configured concurrent-instance limit.';
  if (!input.agentAvailable && !input.autoSpawn) return 'No idle agent is available and automatic agent spawning is disabled.';
  return null;
}

export function getRetryBudget(retryMaxAttempts: number): number {
  return Math.max(1, Math.min(11, Math.floor(retryMaxAttempts) + 1));
}

export function recoverInterruptedWork(
  tasks: TaskRecord[],
  agents: AgentInstance[],
  locks: WorkspaceFileLock[],
): boolean {
  let changed = false;
  for (const task of tasks) {
    if (task.status === 'in-progress') {
      task.status = 'queued';
      task.assignedAgentId = null;
      task.lastError = 'Recovered after runtime restart; returned to queue.';
      changed = true;
    }
  }
  for (const agent of agents) {
    if (agent.status !== 'offline' && agent.status !== 'retiring') {
      if (agent.status !== 'idle' || agent.currentTaskId !== null) changed = true;
      agent.status = 'idle';
      agent.currentTaskId = null;
    }
  }
  if (locks.length > 0) {
    locks.splice(0, locks.length);
    changed = true;
  }
  return changed;
}


/** Derive objective state from all of its tasks; an empty objective is never complete. */
export function getObjectiveStatus(tasks: TaskRecord[]): 'active' | 'completed' | 'failed' {
  if (tasks.length === 0) return 'active';
  if (tasks.some((task) => task.status === 'failed' || task.status === 'blocked')) return 'failed';
  return tasks.every((task) => task.status === 'completed') ? 'completed' : 'active';
}
