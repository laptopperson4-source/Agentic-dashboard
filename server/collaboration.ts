import path from 'node:path';
import type { AgentMessageRecord, TaskRecord } from '../src/shared/types.ts';

export function normalizeWorkspaceLockPath(input: string, platform = process.platform): string | null {
  const raw = input.trim();
  if (!raw || raw.includes('\0') || path.isAbsolute(raw) || path.win32.isAbsolute(raw)) return null;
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
  messages: AgentMessageRecord[],
  objectiveId: string | null,
  recipientAgentId: string,
  limit = 30,
): AgentMessageRecord[] {
  return messages
    .filter((message) =>
      message.objectiveId === objectiveId &&
      (!message.toAgentId || message.toAgentId === recipientAgentId || message.fromAgentId === recipientAgentId),
    )
    .slice(0, Math.max(0, Math.min(200, limit)));
}

export function dependencyResultContext(tasks: TaskRecord[], task: TaskRecord): string {
  const dependencies = task.dependsOnTaskIds
    .map((id) => tasks.find((item) => item.id === id))
    .filter((item): item is TaskRecord => Boolean(item));
  if (!dependencies.length) return 'None';
  return dependencies.map((item) =>
    '- ' + item.title + ' [' + item.status + ']: ' + (item.result ?? item.lastError ?? 'No result recorded.').slice(0, 6000),
  ).join('\n');
}
