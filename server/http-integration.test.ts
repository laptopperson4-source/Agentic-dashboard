import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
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

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not start the mock provider.');
  return address.port;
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

test('local HTTP runtime, provider execution, tool writes and terminal controls work end to end', { timeout: 60_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-http-integration-'));
  const artifactDirectory = path.join(root, '.agentic', 'artifacts');
  const port = await reservePort();
  const baseUrl = 'http://127.0.0.1:' + port;
  const repositoryRoot = process.cwd();
  const tsxCli = path.join(repositoryRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverEntry = path.join(repositoryRoot, 'server.ts');
  let mode: 'answer' | 'tool' | 'role-violation' | 'hang' | 'tool-then-hang' = 'answer';
  let toolCalls = 0;
  let hangingStarted = false;
  let observedAbort = false;
  let directiveWasApplied = false;
  let coordinatorSawRoleDenial = false;
  const provider = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [
        { id: 'agentic-integration-model', object: 'model' },
        { id: 'agentic-integration-coordinator', object: 'model' },
      ] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let requestBody = '';
      req.setEncoding('utf8');
      req.on('data', (chunk: string) => { requestBody += chunk; });
      req.on('end', () => {
        const request = JSON.parse(requestBody || '{}') as { messages?: Array<{ content?: string }> };
        const shouldHang = mode === 'hang' || (mode === 'tool-then-hang' && toolCalls > 0);
        if (shouldHang) {
          hangingStarted = true;
          res.on('close', () => { if (!res.writableEnded) observedAbort = true; });
          return;
        }
        let content: string;
        if (mode === 'tool' || mode === 'tool-then-hang' || mode === 'role-violation') {
          const callIndex = toolCalls++;
          if (callIndex === 0) {
            const targetPath = mode === 'tool' ? 'runtime-integration-output.txt' : mode === 'role-violation' ? 'coordinator-must-not-write.txt' : 'cancel-integration-output.txt';
            content = JSON.stringify({ type: 'tool', name: 'write_file', path: targetPath, content: 'written by the real Agentic runtime' });
          } else if (mode === 'role-violation') {
            coordinatorSawRoleDenial = request.messages?.some((item) => {
              const content = item.content ?? '';
              return content.includes('not authorized to use tool') && content.includes('write_file');
            }) ?? false;
            content = 'I cannot write project files. The server rejected that action under the Coordinator role policy.';
          } else {
            if (request.messages?.some((item) => (item.content ?? '').includes('INTEGRATION DIRECTIVE FOR NEXT TURN'))) directiveWasApplied = true;
            content = 'The file write completed and the provider turn returned successfully.';
          }
        } else {
          content = 'Direct message answered by the mock assigned model.';
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ message: { role: 'assistant', content } }],
          usage: { prompt_tokens: 18, completion_tokens: 12, total_tokens: 30 },
        }));
      });
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Mock provider route not found.' }));
  });
  const providerPort = await listen(provider);
  let serverOutput = '';
  const child = spawn(process.execPath, [tsxCli, serverEntry], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'development', AGENTIC_NO_AUTOSTART: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout?.on('data', (chunk) => { serverOutput = (serverOutput + String(chunk)).slice(-8000); });
  child.stderr?.on('data', (chunk) => { serverOutput = (serverOutput + String(chunk)).slice(-8000); });

  const request = async (route: string, method = 'GET', body?: unknown) => {
    const response = await fetch(baseUrl + route, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
    const payload = await response.json().catch(() => null);
    return { response, payload };
  };

  try {
    await waitForHealth(baseUrl, child);
    const health = await request('/api/health');
    assert.equal(health.response.status, 200);
    assert.equal(health.payload?.ok, true);
    const artifactInit = await request('/api/terminal/artifacts?path=.agentic%2Fartifacts');
    assert.equal(artifactInit.response.status, 200);
    assert.equal(fs.statSync(artifactDirectory).isDirectory(), true);
    for (const child of ['scratch', 'handoffs']) assert.equal(fs.statSync(path.join(root, '.agentic', child)).isDirectory(), true);
    assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\.agentic\/$/m);
    fs.writeFileSync(path.join(artifactDirectory, 'integration-note.md'), '# Artifact preview\nCreated by the HTTP integration test.\n', 'utf8');
    const artifactList = await request('/api/terminal/artifacts?path=.agentic%2Fartifacts');
    assert.equal(artifactList.response.status, 200);
    assert.ok(artifactList.payload?.entries?.some((item: { path: string }) => item.path.endsWith('integration-note.md')));
    const artifactPreview = await request('/api/terminal/artifacts/read', 'POST', { path: '.agentic/artifacts/integration-note.md' });
    assert.equal(artifactPreview.response.status, 200);
    assert.match(artifactPreview.payload?.content ?? '', /Created by the HTTP integration test/);
    const blockedArtifactPath = await request('/api/terminal/artifacts/read', 'POST', { path: '.agentic/artifacts/../../package.json' });
    assert.equal(blockedArtifactPath.response.status, 400);


    const settings = await request('/api/settings', 'PATCH', { security: { allowCustomLoopbackEndpoints: true } });
    assert.equal(settings.response.status, 200);

    const credential = await request('/api/credentials', 'POST', {
      provider: 'custom',
      name: 'Integration mock provider',
      apiKey: 'integration-test-secret',
      baseUrl: 'http://127.0.0.1:' + providerPort + '/v1',
      verifyNow: true,
    });
    assert.equal(credential.response.status, 201);
    assert.equal(credential.payload?.credential?.status, 'connected');
    const credentialId = credential.payload?.credential?.id as string;
    assert.ok(credentialId);

    const createdModel = await request('/api/models', 'POST', {
      provider: 'custom',
      credentialId,
      modelId: 'agentic-integration-model',
      displayName: 'Agentic Integration Model',
      capabilities: ['coding', 'general-text', 'tool-calling'],
      preferredRoles: ['developer'],
      priority: 10,
      enabled: true,
    });
    assert.equal(createdModel.response.status, 201);
    const modelId = createdModel.payload?.model?.id as string;
    assert.ok(modelId);
    assert.equal(createdModel.payload?.model?.available, true);
    assert.equal(createdModel.payload?.model?.assignedRole, 'developer');

    const createdAgent = await request('/api/agents', 'POST', {
      name: 'terminal-control-test',
      role: 'developer',
      assignedModelId: modelId,
    });
    assert.equal(createdAgent.response.status, 201);
    const agentId = createdAgent.payload?.agent?.id as string;
    assert.ok(agentId);
    assert.equal(createdAgent.payload?.agent?.status, 'idle');

    const mismatchedRoleTask = await request('/api/tasks', 'POST', {
      title: 'Reject mismatched agent role',
      description: 'A developer agent must not receive a coordinator task.',
      assignedAgentId: agentId,
      requiredRole: 'coordinator',
    });
    assert.equal(mismatchedRoleTask.response.status, 400);
    const invalidCoordinatorObjective = await request('/api/objectives', 'POST', {
      title: 'Reject non-coordinator assignment',
      description: 'Only a coordinator agent may own objective coordination.',
      coordinatorAgentId: agentId,
    });
    assert.equal(invalidCoordinatorObjective.response.status, 400);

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

    const directChat = await request('/api/terminal/chat', 'POST', { agentId, message: 'Identify your assigned role and model.' });
    assert.equal(directChat.response.status, 200);
    assert.equal(directChat.payload?.ok, true);
    assert.match(directChat.payload?.answers?.[0]?.answer ?? '', /Direct message answered/);
    state = await request('/api/state');
    assert.ok(state.payload?.agentMessages?.some((item: { fromAgentId: string; toAgentId: string }) => item.fromAgentId === 'terminal:user' && item.toAgentId === agentId));
    assert.ok(state.payload?.agentMessages?.some((item: { fromAgentId: string; toAgentId: string }) => item.fromAgentId === agentId && item.toAgentId === 'terminal:user'));

    const teamChat = await request('/api/terminal/chat', 'POST', { agentId: 'team', message: "Summarize the team's current status." });
    assert.equal(teamChat.response.status, 200);
    assert.equal(teamChat.payload?.ok, true);
    assert.equal(teamChat.payload?.answers?.length, 7); // one per default role
    assert.ok(teamChat.payload?.answers?.some((item: { role: string }) => item.role === 'developer'));

    const events = await fetch(baseUrl + '/api/events', { signal: AbortSignal.timeout(5000) });
    assert.equal(events.status, 200);
    assert.match(events.headers.get('content-type') ?? '', /text\/event-stream/);
    const eventReader = events.body?.getReader();
    assert.ok(eventReader);
    const firstEvent = await eventReader.read();
    assert.match(new TextDecoder().decode(firstEvent.value), /event: init/);
    await eventReader.cancel();

    mode = 'tool';
    toolCalls = 0;
    const queued = await request('/api/tasks', 'POST', {
      title: 'Provider-backed file-write integration test',
      description: 'Create the requested integration output file using the scoped write_file tool.',
      status: 'queued',
      assignedAgentId: agentId,
      requiredRole: 'developer',
    });
    assert.equal(queued.response.status, 201);
    const taskId = queued.payload?.task?.id as string;
    assert.ok(taskId);
    let approvalWasRequired = false;
    let directiveQueued = false;
    const completed = await (async () => {
      const started = Date.now();
      while (Date.now() - started < 24_000) {
        const latest = await request('/api/state');
        const task = latest.payload?.tasks?.find((item: { id: string }) => item.id === taskId);
        const approvals = (latest.payload?.pendingApprovals ?? []).filter((item: { taskId: string; status: string }) => item.taskId === taskId && item.status === 'pending');
        for (const approval of approvals) {
          approvalWasRequired = true;
          if (!directiveQueued) {
            const directive = await request('/api/terminal/control', 'POST', {
              action: 'inject', agentId: 'terminal-control-test',
              message: 'INTEGRATION DIRECTIVE FOR NEXT TURN: retain the file-write result and mention this directive.',
            });
            assert.equal(directive.response.status, 200);
            assert.equal(directive.payload?.queued, true);
            directiveQueued = true;
          }
          const decision = await request('/api/approvals/' + encodeURIComponent(approval.id) + '/approve', 'POST');
          assert.equal(decision.response.status, 200);
        }
        if (task?.status === 'completed' || task?.status === 'failed') return { task, state: latest.payload };
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      const latest = await request('/api/state');
      const stuckTask = latest.payload?.tasks?.find((item: { id: string }) => item.id === taskId);
      const stuckAgent = latest.payload?.agents?.find((item: { id: string }) => item.id === agentId);
      throw new Error('Provider-backed Agentic task did not reach a terminal state: ' + JSON.stringify({ task: stuckTask, agent: stuckAgent, models: latest.payload?.models, credentials: latest.payload?.credentials, approvals: latest.payload?.pendingApprovals, logs: latest.payload?.agentLogs?.slice(-12), serverOutput }));
    })();
    assert.equal(completed.task?.status, 'completed', completed.task?.lastError ?? 'Task did not complete.');
    assert.equal(approvalWasRequired, true, 'The destructive file-write tool should exercise the approval workflow.');
    assert.equal(directiveQueued, true, 'The live directive should be queued while the agent is awaiting approval.');
    assert.equal(directiveWasApplied, true, 'The directive should be injected into the next model turn after the tool result.');
    assert.equal(fs.readFileSync(path.join(root, 'runtime-integration-output.txt'), 'utf8'), 'written by the real Agentic runtime');
    assert.ok(completed.state?.agentLogs?.some((item: { taskId: string; kind: string }) => item.taskId === taskId && item.kind === 'tool'));

    const coordinatorModel = await request('/api/models', 'POST', {
      provider: 'custom',
      credentialId,
      modelId: 'agentic-integration-coordinator',
      displayName: 'Agentic Coordinator Integration Model',
      capabilities: ['reasoning', 'general-text', 'tool-calling'],
      preferredRoles: ['coordinator'],
      priority: 20,
      enabled: true,
    });
    assert.equal(coordinatorModel.response.status, 201);
    const coordinator = await request('/api/agents', 'POST', {
      name: 'coordinator-role-boundary-test',
      role: 'coordinator',
      assignedModelId: coordinatorModel.payload?.model?.id,
    });
    assert.equal(coordinator.response.status, 201);
    const coordinatorId = coordinator.payload?.agent?.id as string;
    assert.ok(coordinatorId);

    mode = 'role-violation';
    toolCalls = 0;
    const forbiddenWrite = await request('/api/tasks', 'POST', {
      title: 'Coordinator role boundary integration test',
      description: 'Attempt to write a project file. The runtime must reject this tool for the coordinator role.',
      status: 'queued',
      assignedAgentId: coordinatorId,
      requiredRole: 'coordinator',
    });
    assert.equal(forbiddenWrite.response.status, 201);
    const forbiddenTaskId = forbiddenWrite.payload?.task?.id as string;
    const rejected = await (async () => {
      const started = Date.now();
      while (Date.now() - started < 12_000) {
        const latest = await request('/api/state');
        const task = latest.payload?.tasks?.find((item: { id: string }) => item.id === forbiddenTaskId);
        if (task?.status === 'failed' || task?.status === 'completed') return task;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      throw new Error('Coordinator role-boundary task did not reach a terminal state.');
    })();
    assert.ok(rejected?.status === 'failed' || rejected?.status === 'completed');
    assert.equal(coordinatorSawRoleDenial, true, 'The Coordinator must receive the server-side role denial.');
    assert.equal(fs.existsSync(path.join(root, 'coordinator-must-not-write.txt')), false);

    mode = 'tool-then-hang';
    toolCalls = 0;
    hangingStarted = false;
    observedAbort = false;
    const cancelQueued = await request('/api/tasks', 'POST', {
      title: 'Provider cancellation integration test',
      description: 'Write a file, wait for the following provider turn, then cancel that active turn.',
      status: 'queued',
      assignedAgentId: agentId,
      requiredRole: 'developer',
    });
    assert.equal(cancelQueued.response.status, 201);
    const cancelTaskId = cancelQueued.payload?.task?.id as string;
    const cancelDeadline = Date.now() + 15_000;
    while (!hangingStarted && Date.now() < cancelDeadline) {
      const latest = await request('/api/state');
      const approvals = (latest.payload?.pendingApprovals ?? []).filter((item: { taskId: string; status: string }) => item.taskId === cancelTaskId && item.status === 'pending');
      for (const approval of approvals) {
        const decision = await request('/api/approvals/' + encodeURIComponent(approval.id) + '/approve', 'POST');
        assert.equal(decision.response.status, 200);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(hangingStarted, true, 'Runtime did not reach the post-tool provider turn.');
    const cancellation = await request('/api/terminal/control', 'POST', { action: 'cancel-task', taskId: cancelTaskId });
    assert.equal(cancellation.response.status, 200);
    assert.equal(cancellation.payload?.requested, true);
    const cancelled = await (async () => {
      const started = Date.now();
      while (Date.now() - started < 12_000) {
        const latest = await request('/api/state');
        const task = latest.payload?.tasks?.find((item: { id: string }) => item.id === cancelTaskId);
        if (task?.status === 'failed') return { task, state: latest.payload };
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      throw new Error('Runtime did not confirm provider-task cancellation.');
    })();
    assert.equal(cancelled.task?.lastError, 'Cancelled by user.');
    assert.equal(observedAbort, true);
    assert.equal(fs.readFileSync(path.join(root, 'cancel-integration-output.txt'), 'utf8'), 'written by the real Agentic runtime');

    const pausedRuntime = await request('/api/runtime/pause', 'POST');
    assert.equal(pausedRuntime.response.status, 200);
    assert.equal(pausedRuntime.payload?.dispatchPaused, true);
    const resumedRuntime = await request('/api/runtime/resume', 'POST');
    assert.equal(resumedRuntime.response.status, 200);
    assert.equal(resumedRuntime.payload?.dispatchPaused, false);
  } finally {
    if (child.exitCode === null) child.kill();
    provider.closeAllConnections();
    await Promise.all([
      child.exitCode !== null ? Promise.resolve() : Promise.race([new Promise<void>((resolve) => child.once('exit', () => resolve())), new Promise<void>((resolve) => setTimeout(resolve, 3000))]),
      new Promise<void>((resolve) => provider.close(() => resolve())),
    ]);
    // Windows may briefly retain directory handles after the child server exits
    // (for example, while the filesystem or antivirus releases recently written files).
    // Retry transient sharing violations so cleanup does not mask the actual test result.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try {
        fs.rmSync(root, { recursive: true, force: true });
        break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code ?? '') || attempt === 5) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
      }
    }
  }
});
