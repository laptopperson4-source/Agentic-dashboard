import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dependencyResultContext,
  normalizeWorkspaceLockPath,
  validateTaskDependencies,
  visibleAgentMessages,
} from './collaboration.ts';
import type { AgentMessageRecord, TaskRecord } from '../src/shared/types.ts';

const task = (id: string, dependsOnTaskIds: string[] = [], objectiveId = 'obj-1'): TaskRecord => ({
  id, objectiveId, title: id, description: '', status: 'completed', assignedAgentId: null,
  dependsOnTaskIds, requiredRole: null, inputTokens: 0, outputTokens: 0, lastError: null,
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  completedAt: '2026-01-01T00:00:00Z', result: 'Result for ' + id,
});

test('workspace lock paths normalize consistently and reject unsafe paths', () => {
  assert.equal(normalizeWorkspaceLockPath('src\\App.tsx', 'win32'), 'src/app.tsx');
  assert.equal(normalizeWorkspaceLockPath('./src/app.tsx', 'linux'), 'src/app.tsx');
  assert.equal(normalizeWorkspaceLockPath('../outside.txt', 'linux'), null);
  assert.equal(normalizeWorkspaceLockPath('src/../../outside.txt', 'linux'), null);
  assert.equal(normalizeWorkspaceLockPath('/etc/passwd', 'linux'), null);
  assert.equal(normalizeWorkspaceLockPath('C:\\Windows\\system.ini', 'win32'), null);
  assert.equal(normalizeWorkspaceLockPath('', 'linux'), null);
});

test('task dependency validation rejects missing, duplicate, self and cyclic dependencies', () => {
  const tasks = [task('a'), task('b', ['a']), task('c')];
  assert.deepEqual(validateTaskDependencies(tasks, 'obj-1', 'c', ['a']), { valid: true, error: null });
  assert.equal(validateTaskDependencies(tasks, 'obj-1', 'c', ['missing']).valid, false);
  assert.equal(validateTaskDependencies(tasks, 'obj-1', 'c', ['a', 'a']).valid, false);
  assert.equal(validateTaskDependencies(tasks, 'obj-1', 'c', ['c']).valid, false);
  assert.equal(validateTaskDependencies(tasks, 'obj-1', 'a', ['b']).valid, false);
  assert.equal(validateTaskDependencies(tasks, 'obj-2', 'c', ['a']).valid, false);
});

test('shared agent messages are scoped to an objective and recipient', () => {
  const messages: AgentMessageRecord[] = [
    { id: 'm1', objectiveId: 'obj-1', taskId: 'a', fromAgentId: 'agent-a', toAgentId: null, kind: 'finding', content: 'Broadcast finding', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'm2', objectiveId: 'obj-1', taskId: 'b', fromAgentId: 'agent-b', toAgentId: 'agent-c', kind: 'answer', content: 'Private answer', createdAt: '2026-01-01T00:00:01Z' },
    { id: 'm3', objectiveId: 'obj-2', taskId: 'c', fromAgentId: 'agent-d', toAgentId: null, kind: 'finding', content: 'Other objective', createdAt: '2026-01-01T00:00:02Z' },
  ];
  assert.deepEqual(visibleAgentMessages(messages, 'obj-1', 'agent-c').map((message) => message.id), ['m1', 'm2']);
  assert.deepEqual(visibleAgentMessages(messages, 'obj-1', 'agent-z').map((message) => message.id), ['m1']);
});

test('dependency context includes durable upstream task results', () => {
  const tasks = [task('a'), task('b')];
  const context = dependencyResultContext(tasks, { ...task('c'), dependsOnTaskIds: ['a', 'b'] });
  assert.match(context, /Result for a/);
  assert.match(context, /Result for b/);
});
