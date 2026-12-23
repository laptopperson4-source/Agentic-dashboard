import test from 'node:test';
import assert from 'node:assert/strict';
import { runSlashCommand } from './terminal-commands.ts';

function harness(response: unknown) {
  const calls: Array<{ path: string; method?: string }> = [];
  const lines: string[] = [];
  let consumed: unknown;
  const deps = {
    bridge: { request: async (path: string, method?: string) => { calls.push({ path, method }); return response; } },
    printLine: (value = '') => lines.push(value),
    printCommandError: (error: unknown) => { throw error; },
    currentSnapshot: () => ({ agents: [], tasks: [], models: [], agentLogs: [] }),
    consumeAgentActivity: (snapshot: unknown) => { consumed = snapshot; },
    startShell: async () => {},
    getMainShellId: () => 'main',
  };
  return { deps, calls, lines, get consumed() { return consumed; } };
}

test('/pause interrupts active tasks and reports the runtime result', async () => {
  const snapshot = { tasks: [] };
  const h = harness({ dispatchPaused: true, paused: 3, interrupted: 2, snapshot });
  await runSlashCommand('/pause', h.deps as never);
  assert.deepEqual(h.calls, [{ path: '/api/runtime/pause', method: 'POST' }]);
  assert.match(h.lines.join(' '), /2 active execution\(s\) interrupted/);
  assert.equal(h.consumed, snapshot);
});

test('/task pause and resume target one task ID', async () => {
  const h = harness({ ok: true, message: 'Execution stopped and task paused.' });
  await runSlashCommand('/task pause tsk_one', h.deps as never);
  await runSlashCommand('/task resume tsk_two', h.deps as never);
  assert.deepEqual(h.calls, [
    { path: '/api/tasks/tsk_one/pause', method: 'POST' },
    { path: '/api/tasks/tsk_two/resume', method: 'POST' },
  ]);
});

test('/tasks delete-all deletes all tasks through the bulk endpoint', async () => {
  const h = harness({ deleted: 4, snapshot: { tasks: [] } });
  await runSlashCommand('/tasks delete-all', h.deps as never);
  assert.deepEqual(h.calls, [{ path: '/api/tasks', method: 'DELETE' }]);
  assert.match(h.lines.join(' '), /Permanently deleted 4 task record/);
});

test('/runtime reset clears activity without deleting tasks', async () => {
  const h = harness({ cleared: 9, snapshot: { tasks: [{ id: 'keep' }] } });
  await runSlashCommand('/runtime reset', h.deps as never);
  assert.deepEqual(h.calls, [{ path: '/api/runtime/reset', method: 'POST' }]);
  assert.match(h.lines.join(' '), /Tasks were not deleted/);
});

test('/clear emits the terminal clear and scrollback control sequence', async () => {
  const h = harness(null);
  await runSlashCommand('/clear', h.deps as never);
  assert.equal(h.lines[0], '\u001b[2J\u001b[H\u001b[3J');
});
