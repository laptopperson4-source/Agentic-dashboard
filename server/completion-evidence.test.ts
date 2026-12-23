import assert from 'node:assert/strict';
import test from 'node:test';
import type { TaskRecord } from '../src/shared/types.ts';
import {
  MAX_FIX_ROUNDS,
  createEvidence,
  evaluateCompletion,
  parseVerdict,
  planFixCycle,
  currentTaskId,
  isSuperseded,
  recordCommand,
  recordFileWrite,
  recordFileCreation,
  recordInspection,
  recordToolError,
  summarizeEvidence,
} from './completion-evidence.ts';

test('developer needs a real project file change', () => {
  const evidence = createEvidence();
  assert.match(evaluateCompletion('developer', evidence, 'Done.')!.reason, /No project file/);
  recordFileWrite(evidence, 'a.txt', 'same', 'same');
  recordFileWrite(evidence, '.agentic/artifacts/plan.md', null, 'h');
  assert.ok(evaluateCompletion('developer', evidence, 'Done.'));
  recordFileWrite(evidence, 'b.txt', null, 'h');
  assert.equal(evaluateCompletion('developer', evidence, 'Done.'), null);
});

test('new-file requests require create_file rather than write_file', () => {
  const evidence = createEvidence();
  recordFileWrite(evidence, 'agentic.txt', null, 'sha256');
  const task = { title: 'Create agentic.txt', description: 'Create a new file called agentic.txt' };
  assert.match(evaluateCompletion('developer', evidence, 'Done.', [], false, task)!.reason, /create_file/);
  recordFileCreation(evidence, 'agentic.txt', 'C:/project/agentic.txt', 23, 'sha256');
  assert.equal(evaluateCompletion('developer', evidence, 'Created C:/project/agentic.txt.', [], false, task), null);
});

test('verified creation evidence is included in completion summary', () => {
  const evidence = createEvidence();
  recordFileWrite(evidence, 'agentic.txt', null, 'sha256');
  recordFileCreation(evidence, 'agentic.txt', 'C:/project/agentic.txt', 23, 'sha256');
  const summary = summarizeEvidence('developer', evidence);
  assert.ok(summary?.includes('created agentic.txt'));
  assert.ok(summary?.includes('C:/project/agentic.txt'));
});

test('coordinator synthesis cannot complete without retrieving task results', () => {
  const evidence = createEvidence();
  const synthesis = { title: 'Synthesize objective results: F01', description: 'Review delegated task results.' };
  assert.match(evaluateCompletion('coordinator', evidence, 'Everything is complete.', [], false, synthesis)!.reason, /get_task_results/);
  recordInspection(evidence, 'task-results');
  assert.equal(evaluateCompletion('coordinator', evidence, 'Synthesis complete.', [], false, synthesis), null);
  assert.equal(evaluateCompletion('coordinator', createEvidence(), 'Delegation complete.', [], false, { title: 'Coordinate objective: F01', description: 'Delegate work.' }), null);
});

test('a change that is reverted does not count', () => {
  const evidence = createEvidence();
  recordFileWrite(evidence, 'a.txt', 'one', 'two');
  recordFileWrite(evidence, 'a.txt', 'two', 'one');
  assert.ok(evaluateCompletion('developer', evidence, 'Done.'));
});

test('unresolved write failures and failing checks block completion', () => {
  const evidence = createEvidence();
  recordFileWrite(evidence, 'a.txt', null, 'h');
  recordToolError(evidence, 'create_file', 'b.txt', 'denied');
  assert.match(evaluateCompletion('developer', evidence, 'Done.')!.reason, /b\.txt/);
  recordFileWrite(evidence, 'b.txt', null, 'h');
  recordCommand(evidence, 'project-test', 1, 'boom');
  assert.match(evaluateCompletion('developer', evidence, 'Done.')!.reason, /project-test/);
  recordCommand(evidence, 'project-test', 0, 'ok');
  assert.equal(evaluateCompletion('developer', evidence, 'Done.'), null);
});

test('a tool call buried in prose is never a final answer', () => {
  const reply = 'I will write it now:\n{"type":"tool","name":"write_file","path":"a","content":"b"}';
  assert.match(evaluateCompletion('researcher', createEvidence(), reply)!.reason, /not executed/);
});

test('tester needs a passing test run that is newer than its own edits', () => {
  const evidence = createEvidence();
  assert.equal(evaluateCompletion('tester', evidence, 'All pass.')!.kind, 'missing');
  recordCommand(evidence, 'project-test', 1, 'assertion failed');
  assert.equal(evaluateCompletion('tester', evidence, 'All pass.')!.kind, 'rejected');
  recordCommand(evidence, 'project-test', 0, 'ok');
  assert.equal(evaluateCompletion('tester', evidence, 'All pass.'), null);
  recordFileWrite(evidence, 'a.test.js', null, 'h');
  assert.match(evaluateCompletion('tester', evidence, 'All pass.')!.reason, /after the last test run/);
});

test('reviewer must inspect the changed work and give a verdict', () => {
  const evidence = createEvidence();
  assert.ok(evaluateCompletion('reviewer', evidence, 'VERDICT: PASS'));
  recordInspection(evidence, 'task-results');
  assert.match(evaluateCompletion('reviewer', evidence, 'VERDICT: PASS', ['a.txt'])!.reason, /changed files/);
  recordInspection(evidence, 'a.txt');
  assert.ok(evaluateCompletion('reviewer', evidence, 'Looks fine.', ['a.txt']));
  assert.equal(evaluateCompletion('reviewer', evidence, 'VERDICT: PASS', ['a.txt']), null);
  assert.equal(evaluateCompletion('reviewer', evidence, '**VERDICT:** FAIL', ['a.txt'])!.kind, 'rejected');
  assert.equal(parseVerdict('VERDICT: FAIL\nafter fix\nVERDICT: PASS'), 'PASS');
});

const task = (id: string, requiredRole: TaskRecord['requiredRole'], dependsOnTaskIds: string[] = []): TaskRecord => ({
  id, objectiveId: 'o', title: id, description: id, status: 'queued', assignedAgentId: null, dependsOnTaskIds,
  requiredRole, inputTokens: 0, outputTokens: 0, lastError: null, createdAt: '', updatedAt: '', completedAt: null,
});

test('fix cycles rewire dependents and stop after the limit', () => {
  const tasks = [task('dev', 'developer'), task('test', 'tester', ['dev']), task('synth', 'coordinator', ['test'])];
  let next = 0;
  let failed = tasks[1];
  for (let round = 1; round <= MAX_FIX_ROUNDS; round += 1) {
    const cycle = planFixCycle(tasks, failed, 'boom', () => 'n' + next++)!;
    assert.equal(cycle.fix.requiredRole, 'developer');
    assert.ok(cycle.recheck.dependsOnTaskIds.includes(cycle.fix.id));
    assert.deepEqual(tasks.find((item) => item.id === 'synth')!.dependsOnTaskIds, [cycle.recheck.id]);
    assert.equal(failed.supersededByTaskId, cycle.recheck.id);
    failed = cycle.recheck;
  }
  assert.equal(planFixCycle(tasks, failed, 'boom', () => 'x'), null);
});

test('no fix cycle is created when there is no implementation to fix', () => {
  const tasks = [task('research', 'researcher'), task('check', 'reviewer', ['research'])];
  assert.equal(planFixCycle(tasks, tasks[1], 'boom', () => 'x'), null);
});

test('a fix re-runs checks that already passed and redirects late dependencies', () => {
  const tasks = [task('dev', 'developer'), task('test', 'tester', ['dev']), task('review', 'reviewer', ['test']), task('synth', 'coordinator', ['review'])];
  tasks[1].status = 'completed';
  let next = 0;
  const cycle = planFixCycle(tasks, tasks[2], 'boom', () => 'n' + next++)!;
  const retest = tasks.find((item) => item.id === currentTaskId(tasks, 'test'))!;
  assert.notEqual(retest.id, 'test');
  assert.ok(retest.dependsOnTaskIds.includes(cycle.fix.id));
  assert.deepEqual(cycle.fix.dependsOnTaskIds, []);
  assert.ok(cycle.recheck.dependsOnTaskIds.includes(retest.id));
  assert.ok(isSuperseded(tasks.find((item) => item.id === 'test')!, tasks));
  assert.equal(isSuperseded(tasks.find((item) => item.id === 'test')!, tasks.filter((item) => item !== retest)), false);
});

test('false failures: recovered writes, missing scripts and testers editing files', () => {
  const developer = createEvidence();
  recordToolError(developer, 'write_file', 'src/new/a.ts', 'no parent');
  recordFileWrite(developer, 'src/a.ts', null, 'h');
  recordCommand(developer, 'project-lint', 1, 'npm error Missing script: "lint"');
  assert.ok(evaluateCompletion('developer', developer, 'Done.'));
  assert.equal(evaluateCompletion('developer', developer, 'Done.', [], true), null);

  const tester = createEvidence();
  recordCommand(tester, 'project-test', 1, 'npm error Missing script: "test"');
  assert.equal(evaluateCompletion('tester', tester, 'Done.')!.kind, 'missing');
  recordFileWrite(tester, 'package.json', 'old', 'new');
  recordCommand(tester, 'project-test', 0, 'ok');
  assert.match(evaluateCompletion('tester', tester, 'Done.')!.reason, /must not modify/);
});
