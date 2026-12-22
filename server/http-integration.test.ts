import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

async function reservePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not reserve an integration-test port.');
  const port = address.port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForHealth(baseUrl: string, child: ChildProcess, timeoutMs = 25_000): Promise<void> {
  const started = Date.now();
  let lastError = 'Server has not responded yet.';
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) throw new Error('Agentic test server exited early with code ' + child.exitCode + '.');
    try {
      const response = await fetch(baseUrl + '/api/health', { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
      lastError = 'Health endpoint returned HTTP ' + response.status;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('Agentic test server did not become healthy: ' + lastError);
}

test('local HTTP runtime and terminal-control routes enforce stateful behavior', { timeout: 45_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-http-integration-'));
  const artifactDirectory = path.join(root, '.agentic', 'artifacts');
  fs.mkdirSync(artifactDirectory, { recursive: true });
  fs.writeFileSync(path.join(artifactDirectory, 'integration-note.md'), '# Artifact preview\\nCreated by the HTTP integration test.\\n', 'utf8');
  const port = await reservePort();
  const baseUrl = 'http://127.0.0.1:' + port;
  const repositoryRoot = process.cwd();
  const tsxCli = path.join(repositoryRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverEntry = path.join(repositoryRoot, 'server.ts');
  const child = spawn(process.execPath, [tsxCli, serverEntry], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'development', AGENTIC_NO_AUTOSTART: '1' },
    stdio: 'ignore',
    windowsHide: true,
  });

  const request = async (route: string, method = 'GET', body?: unknown) => {
    const response = await fetch(baseUrl + route, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const payload = await response.json().catch(() => null);
    return { response, payload };
  };

  try {
    await waitForHealth(baseUrl, child);
    const health = await request('/api/health');
    assert.equal(health.response.status, 200);
    assert.equal(health.payload?.ok, true);
    const artifactList = await request('/api/terminal/artifacts?path=.agentic%2Fartifacts');
    assert.equal(artifactList.response.status, 200);
    assert.ok(artifactList.payload?.entries?.some((item: { path: string }) => item.path.endsWith('integration-note.md')));
    const artifactPreview = await request('/api/terminal/artifacts/read', 'POST', { path: '.agentic/artifacts/integration-note.md' });
    assert.equal(artifactPreview.response.status, 200);
    assert.match(artifactPreview.payload?.content ?? '', /Created by the HTTP integration test/);
    const blockedArtifactPath = await request('/api/terminal/artifacts/read', 'POST', { path: '.agentic/artifacts/../../package.json' });
    assert.equal(blockedArtifactPath.response.status, 400);


    const created = await request('/api/agents', 'POST', { name: 'terminal-control-test', role: 'developer' });
    assert.equal(created.response.status, 201);
    const agentId = created.payload?.agent?.id as string;
    assert.ok(agentId);

    const paused = await request('/api/terminal/control', 'POST', { action: 'pause-agent', agentId });
    assert.equal(paused.response.status, 200);
    assert.equal(paused.payload?.updated, true);
    let state = await request('/api/state');
    let agent = state.payload?.agents?.find((item: { id: string }) => item.id === agentId);
    assert.equal(agent?.paused, true);

    const resumed = await request('/api/terminal/control', 'POST', { action: 'resume-agent', agentId });
    assert.equal(resumed.response.status, 200);
    state = await request('/api/state');
    agent = state.payload?.agents?.find((item: { id: string }) => item.id === agentId);
    assert.equal(agent?.paused, false);

    const chat = await request('/api/terminal/chat', 'POST', { agentId, message: 'What is your current role?' });
    assert.equal(chat.response.status, 200);
    assert.equal(chat.payload?.ok, false);
    assert.match(chat.payload?.answers?.[0]?.error ?? '', /assigned model and credential/);

    const rejectedDirective = await request('/api/terminal/control', 'POST', { action: 'inject', agentId, message: 'Change the current implementation.' });
    assert.equal(rejectedDirective.response.status, 409);
    assert.equal(rejectedDirective.payload?.ok, false);

    const queued = await request('/api/tasks', 'POST', { title: 'Queued cancellation integration test', status: 'queued' });
    assert.equal(queued.response.status, 201);
    const taskId = queued.payload?.task?.id as string;
    assert.ok(taskId);
    const cancelled = await request('/api/terminal/control', 'POST', { action: 'cancel-task', taskId });
    assert.equal(cancelled.response.status, 200);
    assert.equal(cancelled.payload?.completed, true);
    state = await request('/api/state');
    const task = state.payload?.tasks?.find((item: { id: string }) => item.id === taskId);
    assert.equal(task?.status, 'failed');
    assert.equal(task?.lastError, 'Cancelled before dispatch.');

    const pausedRuntime = await request('/api/runtime/pause', 'POST');
    assert.equal(pausedRuntime.response.status, 200);
    assert.equal(pausedRuntime.payload?.dispatchPaused, true);
    const resumedRuntime = await request('/api/runtime/resume', 'POST');
    assert.equal(resumedRuntime.response.status, 200);
    assert.equal(resumedRuntime.payload?.dispatchPaused, false);
  } finally {
    child.kill();
    await Promise.race([
      new Promise<void>((resolve) => child.once('exit', () => resolve())),
      new Promise<void>((resolve) => setTimeout(resolve, 3000)),
    ]);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
