import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeAgentMessage,
  canAcquireWorkspaceLock,
  canAcquireWorkspaceMutationLease,
  canWriteWithWorkspaceLease,
  dependencyResultContext,
  evaluateTaskDependencies,
  getRetryBudget,
  getObjectiveStatus,
  getDispatchWaitReason,
  markAgentMessagesDelivered,
  normalizeWorkspaceLockPath,
  isHelperCrossCheckTitle,
  isCoordinatorSynthesisTitle,
  normalizeCoordinatorPlan,
  validateCoordinatorDelegation,
  recoverInterruptedWork,
  validatePlanDependencyIndexes,
  validateTaskDependencies,
  visibleAgentMessages,
} from './collaboration.ts';
import type { AgentInstance, AgentMessageRecord, TaskRecord, WorkspaceFileLock } from '../src/shared/types.ts';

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
  assert.equal(normalizeWorkspaceLockPath('C:relative\\file.txt', 'win32'), null);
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

test('workspace file locks are exclusive across tasks and reusable by their owner', () => {
  const locks: WorkspaceFileLock[] = [
    { path: 'src/app.tsx', taskId: 'task-a', agentId: 'agent-a', acquiredAt: '2026-01-01T00:00:00Z' },
  ];
  assert.equal(canAcquireWorkspaceLock(locks, 'src/app.tsx', 'task-a'), true);
  assert.equal(canAcquireWorkspaceLock(locks, 'src/app.tsx', 'task-b'), false);
  assert.equal(canAcquireWorkspaceLock(locks, 'src/other.tsx', 'task-b'), true);
});

test('workspace-wide mutation leases exclude concurrent file writers and commands', () => {
  const locks: WorkspaceFileLock[] = [
    { path: '__workspace_mutation__', taskId: 'build-task', agentId: 'agent-a', acquiredAt: '2026-01-01T00:00:00Z' },
  ];
  assert.equal(canWriteWithWorkspaceLease(locks, 'writer-task'), false);
  assert.equal(canWriteWithWorkspaceLease(locks, 'build-task'), true);
  assert.equal(canAcquireWorkspaceMutationLease(locks, 'build-task'), true);
  assert.equal(canAcquireWorkspaceMutationLease(locks, 'writer-task'), false);
  assert.equal(canAcquireWorkspaceMutationLease([], 'new-task'), true);
});

test('decomposition dependency indexes must form a forward-safe ordered plan', () => {
  assert.equal(validatePlanDependencyIndexes(3, 2, [0, 1]), null);
  assert.ok(validatePlanDependencyIndexes(3, 1, [2]));
  assert.ok(validatePlanDependencyIndexes(3, 1, [1]));
  assert.ok(validatePlanDependencyIndexes(3, 2, [0, 0]));
  assert.ok(validatePlanDependencyIndexes(3, 2, [-1]));
});

test('failed dependencies block normal work but allow final synthesis after all tasks are terminal', () => {
  const failed = { ...task('failed'), status: 'failed' as const, lastError: 'provider failed' };
  const running = { ...task('running'), status: 'in-progress' as const };
  const normal = { ...task('normal', ['failed']), status: 'queued' as const };
  assert.deepEqual(evaluateTaskDependencies(normal, [failed, normal]), { ready: false, blockedBy: 'failed' });
  const synthesis = { ...task('synthesis', ['failed', 'running']), status: 'queued' as const, runAfterFailures: true };
  assert.deepEqual(evaluateTaskDependencies(synthesis, [failed, running, synthesis]), { ready: false, blockedBy: null });
  const terminal = { ...running, status: 'blocked' as const };
  assert.deepEqual(evaluateTaskDependencies(synthesis, [failed, terminal, synthesis]), { ready: true, blockedBy: null });
});

test('retry budget includes the initial attempt and is bounded', () => {
  assert.equal(getRetryBudget(0), 1);
  assert.equal(getRetryBudget(3), 4);
  assert.equal(getRetryBudget(99), 11);
});

test('runtime recovery requeues interrupted tasks and releases stale file locks', () => {
  const tasks = [{ ...task('a'), status: 'in-progress' as const, assignedAgentId: 'agent-a' }];
  const agents = [{
    id: 'agent-a', name: 'developer-a', role: 'developer', assignedModelId: null, assignedCredentialId: null,
    currentTaskId: 'a', status: 'working', paused: false, contextNamespace: 'ctx-a', inputTokens: 0,
    outputTokens: 0, cachedTokens: 0, startedAt: '2026-01-01T00:00:00Z', executionDurationMs: 0,
    lastActivityAt: '2026-01-01T00:00:00Z', lastAction: 'Working', taskHistory: [],
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  }] as AgentInstance[];
  const locks: WorkspaceFileLock[] = [{ path: 'src/app.tsx', taskId: 'a', agentId: 'agent-a', acquiredAt: '2026-01-01T00:00:00Z' }];
  assert.equal(recoverInterruptedWork(tasks, agents, locks), true);
  assert.equal(tasks[0].status, 'queued');
  assert.equal(tasks[0].assignedAgentId, null);
  assert.equal(agents[0].status, 'idle');
  assert.equal(agents[0].currentTaskId, null);
  assert.equal(locks.length, 0);
});


test('Coordinator cannot finalize without specialist delegation and a Helper cross-check for multi-workstream plans', () => {
  const root = { ...task('coordinator'), status: 'in-progress' as const };
  const specialist = { ...task('specialist'), parentTaskId: root.id, useHelperPool: false };
  const second = { ...task('second'), parentTaskId: root.id, useHelperPool: false };
  const helperWithoutDependencies = { ...task('helper-without-dependencies'), parentTaskId: root.id, useHelperPool: true };
  const helperForOne = { ...task('helper-for-one', [specialist.id]), parentTaskId: root.id, useHelperPool: true };
  const helperForBoth = { ...task('helper-for-both', [specialist.id, second.id]), parentTaskId: root.id, useHelperPool: true };
  const helperForOnlyOneOfTwo = { ...task('helper-for-only-one', [specialist.id]), parentTaskId: root.id, useHelperPool: true };
  assert.match(validateCoordinatorDelegation([root], root.id) ?? '', /at least one specialist/);
  assert.match(validateCoordinatorDelegation([root, helperWithoutDependencies], root.id) ?? '', /at least one specialist/, 'A Helper-only delegation is not specialist execution.');
  assert.match(validateCoordinatorDelegation([root, specialist, second], root.id) ?? '', /Helper-pool/);
  assert.match(validateCoordinatorDelegation([root, specialist, helperWithoutDependencies], root.id) ?? '', /depends on the specialist result/);
  assert.equal(validateCoordinatorDelegation([root, specialist, helperForOne], root.id), null, 'One specialist plus a dependent Helper check is valid.');
  assert.match(validateCoordinatorDelegation([root, specialist, second, helperForOnlyOneOfTwo], root.id) ?? '', /depends on every specialist/);
  assert.equal(validateCoordinatorDelegation([root, specialist, second, helperForBoth], root.id), null, 'The Helper must depend on every specialist workstream.');
});

test('scheduler wait diagnostics explain dependencies, model eligibility, credentials, capacity and agent availability', () => {
  const base = { eligibleModelCount: 1, credentialedModelCount: 1, capacityAvailable: true, agentAvailable: true, autoSpawn: true };
  assert.match(getDispatchWaitReason({ ...base, dependencyPending: true }) ?? '', /dependencies/);
  assert.match(getDispatchWaitReason({ ...base, eligibleModelCount: 0 }) ?? '', /compatible chat model/);
  assert.match(getDispatchWaitReason({ ...base, credentialedModelCount: 0 }) ?? '', /credential/);
  assert.match(getDispatchWaitReason({ ...base, coolingModelCount: 1 }) ?? '', /cooling down/);
  assert.match(getDispatchWaitReason({ ...base, capacityAvailable: false }) ?? '', /concurrent-instance/);
  assert.match(getDispatchWaitReason({ ...base, agentAvailable: false, autoSpawn: false }) ?? '', /spawning/);
});

test('Coordinator plan normalization removes orchestration tasks and remaps specialist dependencies', () => {
  const normalized = normalizeCoordinatorPlan([
    { index: 0, title: 'Coordinate review assignments', description: 'Coordinator-only step', requiredRole: 'coordinator', dependsOnIndexes: [] },
    { index: 1, title: 'Backend architecture audit', description: 'Review backend', requiredRole: 'architect', dependsOnIndexes: [0] },
    { index: 2, title: 'Frontend architecture audit', description: 'Review frontend', requiredRole: 'architect', dependsOnIndexes: [0] },
    { index: 3, title: 'Independent security review', description: 'Review security', requiredRole: 'researcher', dependsOnIndexes: [1, 2] },
  ]);
  assert.equal(normalized.length, 3);
  assert.deepEqual(normalized.map((item) => item.requiredRole), ['architect', 'architect', 'researcher']);
  assert.deepEqual(normalized.map((item) => item.dependsOnIndexes), [[], [], [0, 1]]);
  assert.equal(normalized[0].index, 0);
});

test('Coordinator plan normalization assigns a safe specialist role to unspecified roles', () => {
  const normalized = normalizeCoordinatorPlan([
    { index: 0, title: 'Investigate objective', description: 'Work', requiredRole: null, dependsOnIndexes: [] },
  ]);
  assert.equal(normalized[0].requiredRole, 'researcher');
});


test('helper cross-check plan titles are recognized regardless of capitalization or hyphenation', () => {
  assert.equal(isHelperCrossCheckTitle('Independent Helper cross-check'), true);
  assert.equal(isHelperCrossCheckTitle('Independent Helper Cross-Check'), true);
  assert.equal(isHelperCrossCheckTitle('Backend architecture review'), false);
});


test('Coordinator synthesis titles are recognized and excluded from specialist delegation', () => {
  assert.equal(isCoordinatorSynthesisTitle('Risk Synthesis & Reporting'), true);
  assert.equal(isCoordinatorSynthesisTitle('Synthesize objective results: Audit'), true);
  assert.equal(isCoordinatorSynthesisTitle('Backend Architecture Audit'), false);
  assert.equal(isCoordinatorSynthesisTitle('Review the synthesis engine architecture'), false);
  const root = { ...task('coordinator'), status: 'in-progress' as const };
  const backend = { ...task('backend'), parentTaskId: root.id, useHelperPool: false };
  const frontend = { ...task('frontend'), parentTaskId: root.id, useHelperPool: false };
  const helper = { ...task('helper', ['backend', 'frontend']), parentTaskId: root.id, useHelperPool: true };
  const synthesis = { ...task('synthesis'), title: 'Risk Synthesis & Reporting', parentTaskId: root.id, useHelperPool: false };
  assert.equal(validateCoordinatorDelegation([root, backend, frontend, helper, synthesis], root.id), null);
});


test('terminal conversation messages stay isolated from objective-scoped collaboration context', () => {
  const terminalMessages: AgentMessageRecord[] = [
    { id: 'terminal-q', objectiveId: 'terminal:agent-a', taskId: null, fromAgentId: 'terminal:user', toAgentId: 'agent-a', kind: 'question', content: 'Private terminal question', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'terminal-a', objectiveId: 'terminal:agent-a', taskId: null, fromAgentId: 'agent-a', toAgentId: 'terminal:user', kind: 'answer', content: 'Private terminal answer', createdAt: '2026-01-01T00:00:01Z' },
  ];
  assert.deepEqual(visibleAgentMessages(terminalMessages, null, 'agent-a'), []);
  assert.deepEqual(visibleAgentMessages(terminalMessages, 'objective-1', 'agent-a'), []);
});


test('objective status is evidence-based across every scoped task', () => {
  assert.equal(getObjectiveStatus([]), 'active');
  assert.equal(getObjectiveStatus([{ ...task('queued'), status: 'queued' as const }]), 'active');
  assert.equal(getObjectiveStatus([task('done'), task('done-2')]), 'completed');
  assert.equal(getObjectiveStatus([task('done'), { ...task('failed'), status: 'failed' as const, lastError: 'provider failed' }]), 'failed');
  assert.equal(getObjectiveStatus([{ ...task('blocked'), status: 'blocked' as const }]), 'failed');
});


test('direct messages move from pending to delivered only for their intended recipient', () => {
  const messages: AgentMessageRecord[] = [
    { id: 'direct-1', objectiveId: 'obj-1', taskId: 'task-a', fromAgentId: 'agent-a', toAgentId: 'agent-b', kind: 'finding', content: 'Use the shared API contract.', createdAt: '2026-01-01T00:00:00Z' },
    { id: 'direct-2', objectiveId: 'obj-1', taskId: 'task-a', fromAgentId: 'agent-a', toAgentId: 'agent-c', kind: 'finding', content: 'Private to C.', createdAt: '2026-01-01T00:00:01Z' },
    { id: 'broadcast', objectiveId: 'obj-1', taskId: 'task-a', fromAgentId: 'agent-a', toAgentId: null, kind: 'status', content: 'Shared status.', createdAt: '2026-01-01T00:00:02Z' },
  ];
  assert.deepEqual(markAgentMessagesDelivered(messages, 'agent-b', '2026-01-01T00:00:03Z'), ['direct-1']);
  assert.equal(messages[0].deliveryStatus, 'delivered');
  assert.equal(messages[0].deliveredAt, '2026-01-01T00:00:03Z');
  assert.equal(messages[1].deliveryStatus, undefined);
  assert.deepEqual(markAgentMessagesDelivered(messages, 'agent-b', '2026-01-01T00:00:04Z'), ['direct-1'], 'unacknowledged messages are redelivered');
  assert.equal(messages[0].deliveryAttempts, 2);
  assert.equal(messages[0].lastDeliveredAt, '2026-01-01T00:00:04Z');
});

test('only the addressed agent can acknowledge a direct message and acknowledgement is idempotent', () => {
  const messages: AgentMessageRecord[] = [
    { id: 'direct-1', objectiveId: 'obj-1', taskId: 'task-a', fromAgentId: 'agent-a', toAgentId: 'agent-b', kind: 'finding', content: 'Use the shared API contract.', createdAt: '2026-01-01T00:00:00Z' },
  ];
  assert.equal(acknowledgeAgentMessage(messages, 'direct-1', 'agent-c', '2026-01-01T00:00:02Z', 'Used the finding.'), false);
  assert.equal(acknowledgeAgentMessage(messages, 'missing', 'agent-b', '2026-01-01T00:00:02Z', 'Used the finding.'), false);
  assert.equal(acknowledgeAgentMessage(messages, 'direct-1', 'agent-b', '2026-01-01T00:00:02Z', 'Used the finding.'), false, 'cannot acknowledge before delivery');
  assert.deepEqual(markAgentMessagesDelivered(messages, 'agent-b', '2026-01-01T00:00:01Z'), ['direct-1']);
  assert.equal(acknowledgeAgentMessage(messages, 'direct-1', 'agent-b', '2026-01-01T00:00:02Z', 'too short'), false);
  assert.equal(acknowledgeAgentMessage(messages, 'direct-1', 'agent-b', '2026-01-01T00:00:02Z', 'Applied the API contract in my implementation.'), true);
  assert.equal(messages[0].deliveryStatus, 'acknowledged');
  assert.equal(messages[0].deliveredAt, '2026-01-01T00:00:01Z', 'first delivery timestamp is preserved');
  assert.equal(messages[0].acknowledgedAt, '2026-01-01T00:00:02Z');
  assert.equal(messages[0].acknowledgementNote, 'Applied the API contract in my implementation.');
  assert.equal(acknowledgeAgentMessage(messages, 'direct-1', 'agent-b', '2026-01-01T00:00:03Z', 'Another later usage note.'), true, 'repeated acknowledgement is idempotent');
  assert.equal(messages[0].acknowledgedAt, '2026-01-01T00:00:02Z', 'first acknowledgement timestamp is preserved');
  assert.equal(messages[0].acknowledgementNote, 'Applied the API contract in my implementation.', 'first usage note is preserved');
});


test('unacknowledged direct messages are redelivered after a serialized restart and stop after acknowledgement', () => {
  const original: AgentMessageRecord = {
    id: 'persistent-message', objectiveId: 'obj-1', taskId: 'task-a', fromAgentId: 'agent-a', toAgentId: 'agent-b', kind: 'finding',
    content: 'Use a stable interface.', createdAt: '2026-01-01T00:00:00Z', deliveryStatus: 'delivered',
    deliveredAt: '2026-01-01T00:00:01Z', lastDeliveredAt: '2026-01-01T00:00:01Z', deliveryAttempts: 1,
  };
  const afterRestart = JSON.parse(JSON.stringify([original])) as AgentMessageRecord[];
  assert.deepEqual(markAgentMessagesDelivered(afterRestart, 'agent-b', '2026-01-01T00:00:05Z'), ['persistent-message']);
  assert.equal(afterRestart[0].deliveryAttempts, 2);
  assert.equal(afterRestart[0].deliveredAt, '2026-01-01T00:00:01Z');
  assert.equal(afterRestart[0].lastDeliveredAt, '2026-01-01T00:00:05Z');
  assert.equal(acknowledgeAgentMessage(afterRestart, 'persistent-message', 'agent-b', '2026-01-01T00:00:06Z', 'Used it to update the service contract.'), true);
  assert.deepEqual(markAgentMessagesDelivered(afterRestart, 'agent-b', '2026-01-01T00:00:07Z'), []);
});

test('task-scoped handoffs are visible only to the assigned recipient task and remain correlated to the source task', () => {
  const messages: AgentMessageRecord[] = [
    { id: 'handoff-1', objectiveId: 'obj-1', taskId: 'source-task', toTaskId: 'target-task', fromAgentId: 'agent-a', toAgentId: 'agent-b', kind: 'handoff', content: 'The API contract is stable.', createdAt: '2026-01-01T00:00:00Z' },
  ];
  assert.deepEqual(visibleAgentMessages(messages, 'obj-1', 'agent-b', 30, 'target-task').map((m) => m.id), ['handoff-1']);
  assert.deepEqual(visibleAgentMessages(messages, 'obj-1', 'agent-b', 30, 'other-task'), [], 'same agent must not receive a task-scoped handoff in another task');
  assert.deepEqual(visibleAgentMessages(messages, 'obj-1', 'agent-c', 30, 'target-task'), []);
  assert.deepEqual(visibleAgentMessages(messages, 'obj-2', 'agent-b', 30, 'target-task'), []);
});
