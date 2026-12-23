import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Drives the real server with a scripted mock model. No real provider is involved.

type Script = (prompt: { task: string; turn: number; last: string }) => string;

const tool = (name: string, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'tool', name, ...extra });
const write = (file: string, content: string) => tool('write_file', { path: file, content });
const create = (file: string, content: string) => tool('create_file', { path: file, content });
const runTests = tool('run_command', { command: 'project-test' });

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as net.AddressInfo).port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function withServer(script: () => Script, run: (context: {
  api: (route: string, method?: string, body?: unknown) => Promise<any>;
  workspace: string;
  task: (input: Record<string, unknown>) => Promise<any>;
  settle: (done: (state: any) => boolean) => Promise<any>;
}) => Promise<void>): Promise<void> {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-verified-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-verified-home-'));
  fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({ name: 'fixture', scripts: { test: 'node check.cjs' } }));
  fs.writeFileSync(path.join(workspace, 'check.cjs'), "require('node:assert').equal(require('./sum.cjs')(2, 3), 5);\n");

  const provider = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.method === 'GET') { res.end(JSON.stringify({ data: [{ id: 'mock' }] })); return; }
      const messages = (JSON.parse(body).messages ?? []) as Array<{ role: string; content: string }>;
      const first = messages.find((item) => item.role === 'user')?.content ?? '';
      const content = script()({
        task: /Task: (.*)/.exec(first)?.[1] ?? '',
        turn: messages.filter((item) => item.role === 'assistant').length,
        last: messages.at(-1)?.content ?? '',
      });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    });
  });
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', () => resolve()));

  const port = await freePort();
  let output = '';
  const repository = process.cwd();
  const child = spawn(process.execPath, [path.join(repository, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(repository, 'server.ts')], {
    cwd: workspace,
    env: { ...process.env, HOME: home, USERPROFILE: home, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'development', AGENTIC_NO_AUTOSTART: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', (chunk) => { output = (output + chunk).slice(-6000); });
  child.stderr.on('data', (chunk) => { output = (output + chunk).slice(-6000); });

  const api = async (route: string, method = 'GET', body?: unknown) => {
    const response = await fetch('http://127.0.0.1:' + port + route, {
      method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    return response.json() as Promise<any>;
  };

  try {
    let healthy = false;
    for (let i = 0; i < 150 && !healthy; i += 1) {
      healthy = await api('/api/health').then((value) => value.ok === true, () => false);
      if (!healthy) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.ok(healthy, 'server did not start:\n' + output);
    await api('/api/settings', 'PATCH', { security: { allowCustomLoopbackEndpoints: true }, projectPermissions: { approvalMode: 'autonomous', allowCommandExecution: true } });
    const credential = await api('/api/credentials', 'POST', { provider: 'custom', name: 'mock', apiKey: 'k', baseUrl: 'http://127.0.0.1:' + (provider.address() as net.AddressInfo).port + '/v1', verifyNow: true });
    await api('/api/models', 'POST', { provider: 'custom', credentialId: credential.credential.id, modelId: 'mock', displayName: 'mock', capabilities: ['coding', 'general-text', 'tool-calling'], preferredRoles: [], priority: 1, enabled: true });

    const task = async (input: Record<string, unknown>) => (await api('/api/tasks', 'POST', { status: 'queued', description: 'fixture', ...input })).task;
    const settle = async (done: (state: any) => boolean) => {
      for (let i = 0; i < 300; i += 1) {
        const state = await api('/api/state');
        if (done(state)) return state;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const state = await api('/api/state');
      assert.fail('did not settle: ' + JSON.stringify(state.tasks.map((item: any) => [item.title, item.status, item.lastError, item.dispatchReason])));
    };
    await run({ api, workspace: fs.realpathSync(workspace), task, settle });
  } finally {
    child.kill();
    provider.closeAllConnections();
    provider.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
    for (const directory of [workspace, home]) fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('unproven work is reported as failed, not completed', { timeout: 120_000 }, async () => {
  const script: Script = ({ task, turn }) => {
    if (task === 'create new file') return turn === 0 ? create('created-by-agentic.txt', 'Created and verified by Agentic.\\n') : 'Created the requested file.';
    if (task === 'refusal') return 'I cannot do this. No files were changed.';
    if (task === 'prose tool call') return 'Sure: ' + write('x.txt', 'x');
    if (task === 'identical write') return turn === 0 ? write('same.txt', 'same') : 'Updated the file.';
    if (task === 'endless') return tool('list_files', { path: '' });
    if (task === 'no tests') return 'All tests pass.';
    if (task === 'corrected after nudge') return turn === 0 ? 'Done.' : turn === 1 ? write('real.txt', 'real') : 'Wrote real.txt.';
    return 'unexpected';
  };
  await withServer(() => script, async ({ workspace, task, settle }) => {
    fs.writeFileSync(path.join(workspace, 'same.txt'), 'same');
    const cases: Array<[string, string, string, RegExp | null]> = [
      ['create new file', 'developer', 'completed', null],
      ['refusal', 'developer', 'failed', /No project file was changed/],
      ['prose tool call', 'developer', 'failed', /No project file was changed/],
      ['identical write', 'developer', 'failed', /No project file was changed/],
      ['endless', 'developer', 'failed', /40-step/],
      ['no tests', 'tester', 'failed', /No test run/],
      ['corrected after nudge', 'developer', 'completed', null],
    ];
    for (const [title, requiredRole, status, error] of cases) {
      const created = await task({ title, requiredRole });
      const state = await settle((value) => ['completed', 'failed'].includes(value.tasks.find((item: any) => item.id === created.id)?.status));
      const result = state.tasks.find((item: any) => item.id === created.id);
      assert.equal(result.status, status, title + ': ' + result.lastError);
      if (error) assert.match(result.lastError, error, title);
      else if (title === 'create new file') assert.match(result.result, /^Runtime evidence: changed created-by-agentic\.txt/);
      else assert.match(result.result, /^Runtime evidence: changed real\.txt/);
    }
    assert.equal(fs.readFileSync(path.join(workspace, 'created-by-agentic.txt'), 'utf8'), 'Created and verified by Agentic.\\n');
    assert.equal(fs.existsSync(path.join(workspace, 'x.txt')), false);
  });
});

async function implementTestAndReview(fixWorks: boolean): Promise<void> {
  let objectiveStarted = false;
  const plan = JSON.stringify([
    { title: 'Implement sum', description: 'Write sum.cjs', requiredRole: 'developer', dependsOnIndexes: [] },
    { title: 'Test sum', description: 'Run the tests', requiredRole: 'tester', dependsOnIndexes: [0] },
    { title: 'Review sum', description: 'Review sum.cjs', requiredRole: 'reviewer', dependsOnIndexes: [1] },
  ]);
  const script: Script = ({ task, turn, last }) => {
    if (last.startsWith('Decompose this engineering objective') || (!task && turn === 0)) return plan;
    if (task.startsWith('Coordinate objective:')) {
      // Delegation itself is covered by the coordinator tests; here the fallback builds the graph from the plan.
      objectiveStarted = true;
      return 'Here is my plan.';
    }
    if (task.startsWith('Synthesize objective results:')) {
      return turn === 0 ? tool('get_task_results', {}) : 'Summary based on the retrieved task results.';
    }
    if (task === 'Implement sum') return turn === 0 ? write('sum.cjs', 'module.exports = (a, b) => a - b;\n') : 'Implemented.';
    if (task.startsWith('Fix ')) {
      const source = fixWorks ? 'module.exports = (a, b) => a + b;\n' : 'module.exports = () => ' + task.length + Math.random() + ';\n';
      return turn === 0 ? write('sum.cjs', source) : 'Fixed.';
    }
    if (task.includes('Test sum')) return turn === 0 ? runTests : 'Reported the test outcome.';
    if (task.includes('Review sum') || task.includes('cross-check')) return turn === 0 ? tool('read_file', { path: 'sum.cjs' }) : 'Checked.\nVERDICT: PASS';
    return 'Summary of the objective.';
  };
  await withServer(() => script, async ({ api, workspace, settle }) => {
    const created = await api('/api/objectives', 'POST', {
      title: 'Add sum', description: 'Add a sum function with tests.',
    });
    assert.ok(created.objective?.id, JSON.stringify(created));
    const state = await settle((value) => value.objectives.length > 0 && value.tasks.length > 1 &&
      value.tasks.every((item: any) => !['queued', 'in-progress'].includes(item.status)));
    assert.ok(objectiveStarted);
    const summary = JSON.stringify(state.tasks.map((item: any) => [item.title, item.status, item.lastError]));
    const fixes = state.tasks.filter((item: any) => item.title.startsWith('Fix '));
    if (fixWorks) {
      assert.equal(state.objectives[0].status, 'completed', summary);
      assert.equal(fixes.length, 1, summary);
      const recheck = state.tasks.find((item: any) => item.title === 'Re-check 1: Test sum');
      assert.match(recheck.result, /project-test \(exit 0\)/);
      assert.match(fs.readFileSync(path.join(workspace, 'sum.cjs'), 'utf8'), /a \+ b/);
    } else {
      assert.equal(state.objectives[0].status, 'failed', summary);
      assert.equal(fixes.length, 2, summary);
      assert.equal(state.tasks.find((item: any) => item.title === 'Review sum').status, 'blocked', summary);
    }
  });
}

test('a failing test triggers a fix, a passing re-check and a completed objective', { timeout: 120_000 }, async () => {
  await implementTestAndReview(true);
});

test('an unfixable test fails the objective after the bounded fix rounds', { timeout: 120_000 }, async () => {
  await implementTestAndReview(false);
});

test('a speech model cannot be given a role by hand or by dispatch', { timeout: 120_000 }, async () => {
  await withServer(() => () => 'ok', async ({ api }) => {
    const state = await api('/api/state');
    const chat = state.models[0];
    const secondary = await api('/api/models', 'POST', { provider: 'custom', credentialId: chat.credentialId, modelId: 'mock-secondary', displayName: 'Secondary chat', capabilities: ['coding', 'general-text', 'tool-calling'], preferredRoles: [], priority: 2, enabled: true });
    assert.ok(secondary.model, JSON.stringify(secondary).slice(0, 300));
    const added = await api('/api/models', 'POST', { provider: 'custom', credentialId: chat.credentialId, modelId: 'voice-tts', displayName: 'Voice', capabilities: ['general-text'], preferredRoles: ['developer'], priority: 1, enabled: true });
    const speech = added.model;
    assert.ok(speech, JSON.stringify(added).slice(0, 300) + ' chat=' + JSON.stringify(chat ?? null).slice(0, 200));
    assert.equal(speech.assignedRole, null);
    assert.match((await api('/api/agents', 'POST', { name: 'a', role: 'developer', assignedModelId: speech.id })).error, /cannot be given/);
    const agent = (await api('/api/agents', 'POST', { name: 'b', role: 'developer', assignedModelId: secondary.model.id })).agent;
    assert.match((await api('/api/agents/' + agent.id, 'PATCH', { assignedModelId: speech.id })).error, /cannot be given/);
    assert.match((await api('/api/models/' + speech.id, 'PATCH', { assignedRole: 'developer' })).error, /not (eligible|compatible)/);
    // Marking an in-use model as audio generation takes it away from its agents.
    await api('/api/models/' + secondary.model.id, 'PATCH', { capabilities: ['audio-output'] });
    const after = (await api('/api/state')).agents.find((item: any) => item.id === agent.id);
    assert.equal(after.assignedModelId, null);
  });
});
