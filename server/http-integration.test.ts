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

async function waitForHealth(baseUrl: string, child: ChildProcess, getServerOutput: () => string, getSpawnError: () => Error | null, timeoutMs = 25_000): Promise<void> {
  const started = Date.now();
  let lastError = 'Server has not responded yet.';
  while (Date.now() - started < timeoutMs) {
    const spawnError = getSpawnError();
    if (spawnError) throw new Error('Could not spawn Agentic test server: ' + spawnError.message + '\nServer output:\n' + (getServerOutput() || '(no stdout/stderr captured)'));
    if (child.exitCode !== null) throw new Error('Agentic test server exited early with code ' + child.exitCode + '.\nServer output:\n' + (getServerOutput() || '(no stdout/stderr captured)'));
    try {
      const response = await fetch(baseUrl + '/api/health', { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
      lastError = 'Health endpoint returned HTTP ' + response.status;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('Agentic test server did not become healthy: ' + lastError + '\nServer output:\n' + (getServerOutput() || '(no stdout/stderr captured)'));
}

test('local HTTP runtime, provider execution, tool writes and terminal controls work end to end', { timeout: 100_000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-http-integration-'));
  const artifactDirectory = path.join(root, '.agentic', 'artifacts');
  const port = await reservePort();
  const baseUrl = 'http://127.0.0.1:' + port;
  const repositoryRoot = process.cwd();
  const tsxCli = path.join(repositoryRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const serverEntry = path.join(repositoryRoot, 'server.ts');
  let mode: 'answer' | 'tool' | 'hang' | 'tool-then-hang' | 'coordinator' | 'coordinator-fallback' = 'answer';
  let toolCalls = 0;
  let coordinatorCalls = 0;
  let coordinatorBackendToolCalls = 0;
  let coordinatorHelperToolCalls = 0;
  let coordinatorSynthesisToolCalls = 0;
  let synthesisSawDelegatedEvidence = false;
  let fallbackCoordinatorCalls = 0;
  let fallbackBackendToolCalls = 0;
  let fallbackHelperToolCalls = 0;
  let fallbackSynthesisSawEvidence = false;
  let fallbackSynthesisToolCalls = 0;
  let hangingStarted = false;
  let observedAbort = false;
  let directiveWasApplied = false;
  const provider = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'agentic-integration-model', object: 'model' }] }));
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
        const conversation = (request.messages ?? []).map((item) => item.content ?? '').join('\\n');
        if (mode === 'coordinator-fallback' && conversation.includes('Task: Coordinate objective:')) {
          fallbackCoordinatorCalls++;
          content = 'I have prepared a plan, but I am deliberately not invoking orchestration tools.';
        } else if (mode === 'coordinator-fallback' && conversation.includes('Task: Synthesize objective results:')) {
          if (fallbackSynthesisToolCalls++ === 0) {
            content = JSON.stringify({ type: 'tool', name: 'get_task_results' });
          } else {
            fallbackSynthesisSawEvidence = conversation.includes('Fallback backend specialist result:') &&
              conversation.includes('Fallback architecture specialist result:') &&
              conversation.includes('Fallback Helper cross-check result:');
            content = 'Fallback synthesis: all fallback specialist and Helper results were reviewed and integrated.';
          }
        } else if (mode === 'coordinator-fallback' && conversation.includes('Task: Fallback backend specialist work')) {
          if (fallbackBackendToolCalls++ === 0) {
            content = JSON.stringify({ type: 'tool', name: 'write_file', path: 'fallback-backend-output.txt', content: 'Fallback backend implementation evidence.' });
          } else {
            content = 'Fallback backend specialist result: the backend workstream completed.';
          }
        } else if (mode === 'coordinator-fallback' && conversation.includes('Task: Fallback architecture specialist work')) {
          content = 'Fallback architecture specialist result: the architecture workstream completed.';
        } else if (mode === 'coordinator-fallback' && conversation.includes('Task: Independent Helper cross-check')) {
          if (fallbackHelperToolCalls++ === 0) {
            content = JSON.stringify({ type: 'tool', name: 'read_file', path: 'fallback-backend-output.txt' });
          } else {
            content = 'Fallback Helper cross-check result: both specialist workstreams were independently checked.\nVERDICT: PASS';
          }
        } else if (mode === 'coordinator' && conversation.includes('Task: Coordinate objective:')) {
          const callIndex = coordinatorCalls++;
          if (callIndex === 0) {
            content = JSON.stringify({ type: 'tool', name: 'delegate_task', title: 'Backend specialist integration work', description: 'Produce a backend specialist result for the integration objective.', requiredRole: 'developer' });
          } else if (callIndex === 1) {
            content = JSON.stringify({ type: 'tool', name: 'delegate_task', title: 'Architecture specialist integration work', description: 'Produce an independent architecture specialist result for the integration objective.', requiredRole: 'architect' });
          } else if (callIndex === 2) {
            const specialistIds = [...new Set(Array.from(conversation.matchAll(/"id":"(tsk_[^"]+)"/g), (match) => match[1]))];
            content = JSON.stringify({ type: 'tool', name: 'delegate_task', title: 'Independent Helper cross-check', description: 'Independently cross-check both specialist results and report evidence-backed findings.', requiredRole: 'reviewer', dependsOnTaskIds: specialistIds, useHelperPool: true });
          } else if (callIndex === 3) {
            content = JSON.stringify({ type: 'tool', name: 'finalize_objective' });
          } else {
            content = 'Coordinator delegated both specialist workstreams and the independent Helper cross-check, then queued final synthesis.';
          }
        } else if (mode === 'coordinator' && conversation.includes('Task: Synthesize objective results:')) {
          if (coordinatorSynthesisToolCalls++ === 0) {
            content = JSON.stringify({ type: 'tool', name: 'get_task_results' });
          } else {
            synthesisSawDelegatedEvidence = conversation.includes('Backend specialist result:') &&
              conversation.includes('Architecture specialist result:') &&
              conversation.includes('Helper cross-check result:');
            content = 'Integrated synthesis: both specialist workstreams completed and the independent Helper cross-check confirmed their findings.';
          }
        } else if (mode === 'coordinator' && conversation.includes('Task: Backend specialist integration work')) {
          if (coordinatorBackendToolCalls++ === 0) {
            content = JSON.stringify({ type: 'tool', name: 'write_file', path: 'coordinator-backend-output.txt', content: 'Backend implementation evidence.' });
          } else {
            content = 'Backend specialist result: implemented and verified the backend workstream.';
          }
        } else if (mode === 'coordinator' && conversation.includes('Task: Architecture specialist integration work')) {
          content = 'Architecture specialist result: independently reviewed the architecture and recorded findings.';
        } else if (mode === 'coordinator' && conversation.includes('Task: Independent Helper cross-check')) {
          if (coordinatorHelperToolCalls++ === 0) {
            content = JSON.stringify({ type: 'tool', name: 'read_file', path: 'coordinator-backend-output.txt' });
          } else {
            content = 'Helper cross-check result: both specialist results were independently reviewed; no unresolved contradictions were found.\nVERDICT: PASS';
          }
        } else if (mode === 'tool' || mode === 'tool-then-hang') {
          const callIndex = toolCalls++;
          if (callIndex === 0) {
            const targetPath = mode === 'tool' ? 'runtime-integration-output.txt' : 'cancel-integration-output.txt';
            content = JSON.stringify({ type: 'tool', name: 'create_file', path: targetPath, content: 'written by the real Agentic runtime' });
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
  let spawnError: Error | null = null;
  const child = spawn(process.execPath, [tsxCli, serverEntry], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'development', AGENTIC_NO_AUTOSTART: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout?.on('data', (chunk) => { serverOutput = (serverOutput + String(chunk)).slice(-8000); });
  child.stderr?.on('data', (chunk) => { serverOutput = (serverOutput + String(chunk)).slice(-8000); });
  child.on('error', (error) => {
    spawnError = error;
    serverOutput = (serverOutput + '\n[spawn error] ' + error.message).slice(-8000);
  });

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
    await waitForHealth(baseUrl, child, () => serverOutput, () => spawnError);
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
      preferredRoles: ['architect', 'researcher', 'developer', 'reviewer', 'tester', 'debugger', 'coordinator'],
      priority: 10,
      enabled: true,
    });
    assert.equal(createdModel.response.status, 201);
    const modelId = createdModel.payload?.model?.id as string;
    assert.ok(modelId);
    assert.equal(createdModel.payload?.model?.available, true);
    assert.equal(createdModel.payload?.model?.assignedRole, 'developer');

    const createdHelperModel = await request('/api/models', 'POST', {
      provider: 'custom',
      credentialId,
      modelId: 'agentic-integration-model',
      displayName: 'Agentic Integration Helper Model',
      capabilities: ['general-text', 'tool-calling'],
      preferredRoles: ['reviewer'],
      priority: 5,
      enabled: true,
    });
    assert.equal(createdHelperModel.response.status, 201);
    const helperModelId = createdHelperModel.payload?.model?.id as string;
    assert.ok(helperModelId);
    const helperRoleAssigned = await request('/api/models/' + encodeURIComponent(helperModelId), 'PATCH', { assignedRole: 'helper' });
    assert.equal(helperRoleAssigned.response.status, 200);
    assert.equal(helperRoleAssigned.payload?.model?.assignedRole, 'helper');

    const createdAgent = await request('/api/agents', 'POST', {
      name: 'terminal-control-test',
      role: 'developer',
      assignedModelId: modelId,
    });
    assert.equal(createdAgent.response.status, 201);
    const agentId = createdAgent.payload?.agent?.id as string;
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

    const directChatById = await request('/api/terminal/chat', 'POST', { agentId, role: 'coordinator', message: 'Identify your assigned role and model.' });
    assert.equal(directChatById.response.status, 409);
    const directChat = await request('/api/terminal/chat', 'POST', { agentId, role: 'developer', message: 'Identify your assigned role and model.' });
    assert.equal(directChat.response.status, 200);
    assert.equal(directChat.payload?.ok, true);
    assert.match(directChat.payload?.answers?.[0]?.answer ?? '', /Direct message answered/);
    assert.equal(directChat.payload?.answers?.[0]?.role, 'developer');
    assert.ok(directChat.payload?.answers?.[0]?.agentName);
    const respondingAgentId = directChat.payload?.answers?.[0]?.agentId;
    state = await request('/api/state');
    assert.ok(state.payload?.agentMessages?.some((item: { fromAgentId: string; toAgentId: string }) => item.fromAgentId === 'terminal:user' && item.toAgentId === respondingAgentId));
    assert.ok(state.payload?.agentMessages?.some((item: { fromAgentId: string; toAgentId: string }) => item.fromAgentId === respondingAgentId && item.toAgentId === 'terminal:user'));

    const teamChat = await request('/api/terminal/chat', 'POST', { agentId: 'team', role: 'team', message: "Summarize the team's current status." });
    assert.equal(teamChat.response.status, 200);
    assert.equal(teamChat.payload?.ok, true);
    assert.equal(teamChat.payload?.answers?.length, 7);
    assert.ok(teamChat.payload?.answers?.some((answer: { role: string }) => answer.role === 'developer'));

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
    const runtimePausedForAssignmentTest = await request('/api/runtime/pause', 'POST');
    assert.equal(runtimePausedForAssignmentTest.response.status, 200);
    const taskPayload = {
      title: 'Provider-backed file-write integration test',
      description: 'Create the requested integration output file using the scoped create_file tool.',
      status: 'queued',
      assignedAgentId: agentId,
      requiredRole: 'developer',
    };
    const queued = await request('/api/tasks', 'POST', taskPayload);
    assert.equal(queued.response.status, 201);
    const duplicateAssignment = await request('/api/tasks', 'POST', taskPayload);
    assert.equal(duplicateAssignment.response.status, 409);
    assert.match(duplicateAssignment.payload?.error ?? '', /already has a queued or running task/i);
    const runtimeResumedAfterAssignmentTest = await request('/api/runtime/resume', 'POST');
    assert.equal(runtimeResumedAfterAssignmentTest.response.status, 200);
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

    mode = 'coordinator';
    coordinatorCalls = 0;
    coordinatorBackendToolCalls = 0;
    coordinatorHelperToolCalls = 0;
    synthesisSawDelegatedEvidence = false;
    const objectiveCreated = await request('/api/objectives', 'POST', {
      title: 'Coordinator lifecycle integration objective',
      description: 'Verify specialist delegation, independent Helper review, and evidence-gated final synthesis.',
      manualTasks: [
        { title: 'Backend specialist integration work', description: 'Complete backend implementation work.', requiredRole: 'developer' },
        { title: 'Architecture specialist integration work', description: 'Complete an independent architecture review.', requiredRole: 'architect' },
      ],
    });
    assert.equal(objectiveCreated.response.status, 201);
    const objectiveId = objectiveCreated.payload?.objective?.id as string;
    assert.ok(objectiveId);
    const objectiveCompleted = await (async () => {
      const started = Date.now();
      while (Date.now() - started < 30_000) {
        const latest = await request('/api/state');
        const objective = latest.payload?.objectives?.find((item: { id: string }) => item.id === objectiveId);
        const tasks = (latest.payload?.tasks ?? []).filter((item: { objectiveId: string }) => item.objectiveId === objectiveId);
        for (const approval of (latest.payload?.pendingApprovals ?? []).filter((item: { taskId: string; status: string }) => tasks.some((task: { id: string }) => task.id === item.taskId) && item.status === 'pending')) {
          const decision = await request('/api/approvals/' + encodeURIComponent(approval.id) + '/approve', 'POST');
          assert.equal(decision.response.status, 200);
        }
        if (objective?.status === 'completed' || objective?.status === 'failed') return { objective, tasks, state: latest.payload };
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const latest = await request('/api/state');
      const tasks = (latest.payload?.tasks ?? []).filter((item: { objectiveId: string }) => item.objectiveId === objectiveId);
      throw new Error('Coordinator lifecycle did not reach a terminal objective state: ' + JSON.stringify({ tasks, agents: latest.payload?.agents, logs: latest.payload?.agentLogs?.slice(-20), serverOutput }));
    })();
    assert.equal(objectiveCompleted.objective?.status, 'completed', JSON.stringify(objectiveCompleted.tasks));
    const objectiveTasks = objectiveCompleted.tasks as Array<{ id: string; title: string; status: string; result: string | null; assignedAgentId: string | null; dependsOnTaskIds: string[]; useHelperPool?: boolean }>;
    const coordinatorTask = objectiveTasks.find((item) => item.title.startsWith('Coordinate objective:'));
    const backendTask = objectiveTasks.find((item) => item.title === 'Backend specialist integration work');
    const architectureTask = objectiveTasks.find((item) => item.title === 'Architecture specialist integration work');
    const helperTask = objectiveTasks.find((item) => item.title === 'Independent Helper cross-check');
    const synthesisTask = objectiveTasks.find((item) => item.title.startsWith('Synthesize objective results:'));
    assert.ok(coordinatorTask, 'The objective must have a Coordinator task.');
    assert.ok(backendTask && architectureTask, 'Both specialist workstreams must be delegated.');
    assert.ok(helperTask?.useHelperPool, 'The independent cross-check must execute through the Helper pool.');
    assert.ok(synthesisTask, 'Final synthesis must be queued.');
    const helperAgent = objectiveCompleted.state?.agents?.find((item: { id: string }) => item.id === helperTask?.assignedAgentId);
    const backendAgent = objectiveCompleted.state?.agents?.find((item: { id: string }) => item.id === backendTask?.assignedAgentId);
    const architectureAgent = objectiveCompleted.state?.agents?.find((item: { id: string }) => item.id === architectureTask?.assignedAgentId);
    assert.equal(helperAgent?.assignedModelId, helperModelId, 'Helper work must execute on the dedicated Helper-pool model.');
    assert.notEqual(backendAgent?.assignedModelId, helperModelId, 'Backend specialist work must not consume the dedicated Helper-pool model.');
    assert.notEqual(architectureAgent?.assignedModelId, helperModelId, 'Architecture specialist work must not consume the dedicated Helper-pool model.');
    for (const task of [coordinatorTask, backendTask, architectureTask, helperTask, synthesisTask]) {
      assert.equal(task.status, 'completed', task.title + ' did not complete: ' + task.result);
    }
    assert.ok(helperTask.dependsOnTaskIds.includes(backendTask.id) && helperTask.dependsOnTaskIds.includes(architectureTask.id), 'Helper cross-check must depend on both specialist work products.');
    assert.ok(synthesisTask.dependsOnTaskIds.includes(coordinatorTask.id));
    for (const delegated of [backendTask, architectureTask, helperTask]) {
      assert.ok(synthesisTask.dependsOnTaskIds.includes(delegated.id), 'Synthesis must wait for ' + delegated.title);
    }
    assert.equal(synthesisSawDelegatedEvidence, true, 'Final synthesis must receive the completed specialist and Helper results in its dependency context.');
    assert.match(synthesisTask.result ?? '', /Integrated synthesis/);
    assert.equal(coordinatorCalls, 5, 'Coordinator must make four orchestration tool calls and one final response.');

    mode = 'coordinator-fallback';
    fallbackCoordinatorCalls = 0;
    fallbackBackendToolCalls = 0;
    fallbackHelperToolCalls = 0;
    fallbackSynthesisSawEvidence = false;
    const fallbackObjectiveCreated = await request('/api/objectives', 'POST', {
      title: 'Coordinator deterministic fallback integration objective',
      description: 'Verify server-side fallback delegation when the Coordinator repeatedly returns prose instead of using orchestration tools.',
      manualTasks: [
        { title: 'Fallback backend specialist work', description: 'Complete the backend workstream.', requiredRole: 'developer' },
        { title: 'Fallback architecture specialist work', description: 'Complete the architecture workstream.', requiredRole: 'architect' },
      ],
    });
    assert.equal(fallbackObjectiveCreated.response.status, 201);
    const fallbackObjectiveId = fallbackObjectiveCreated.payload?.objective?.id as string;
    assert.ok(fallbackObjectiveId);
    const fallbackCompleted = await (async () => {
      const started = Date.now();
      while (Date.now() - started < 30_000) {
        const latest = await request('/api/state');
        const objective = latest.payload?.objectives?.find((item: { id: string }) => item.id === fallbackObjectiveId);
        const tasks = (latest.payload?.tasks ?? []).filter((item: { objectiveId: string }) => item.objectiveId === fallbackObjectiveId);
        for (const approval of (latest.payload?.pendingApprovals ?? []).filter((item: { taskId: string; status: string }) => tasks.some((task: { id: string }) => task.id === item.taskId) && item.status === 'pending')) {
          const decision = await request('/api/approvals/' + encodeURIComponent(approval.id) + '/approve', 'POST');
          assert.equal(decision.response.status, 200);
        }
        if (objective?.status === 'completed' || objective?.status === 'failed') return { objective, tasks, state: latest.payload };
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      const latest = await request('/api/state');
      const tasks = (latest.payload?.tasks ?? []).filter((item: { objectiveId: string }) => item.objectiveId === fallbackObjectiveId);
      throw new Error('Coordinator fallback lifecycle did not reach a terminal objective state: ' + JSON.stringify({ tasks, agents: latest.payload?.agents, logs: latest.payload?.agentLogs?.slice(-20), serverOutput }));
    })();
    assert.equal(fallbackCompleted.objective?.status, 'completed', JSON.stringify(fallbackCompleted.tasks));
    const fallbackTasks = fallbackCompleted.tasks as Array<{ id: string; title: string; status: string; result: string | null; assignedAgentId: string | null; dependsOnTaskIds: string[]; useHelperPool?: boolean }>;
    const fallbackCoordinator = fallbackTasks.find((item) => item.title.startsWith('Coordinate objective:'));
    const fallbackBackend = fallbackTasks.find((item) => item.title === 'Fallback backend specialist work');
    const fallbackArchitecture = fallbackTasks.find((item) => item.title === 'Fallback architecture specialist work');
    const fallbackHelper = fallbackTasks.find((item) => item.title === 'Independent Helper cross-check');
    const fallbackSynthesis = fallbackTasks.find((item) => item.title.startsWith('Synthesize objective results:'));
    assert.ok(fallbackCoordinator && fallbackBackend && fallbackArchitecture && fallbackHelper?.useHelperPool && fallbackSynthesis);
    assert.match(fallbackCoordinator.result ?? '', /fallback activated/);
    assert.ok(fallbackHelper.dependsOnTaskIds.includes(fallbackBackend.id) && fallbackHelper.dependsOnTaskIds.includes(fallbackArchitecture.id), 'Fallback Helper must depend on every specialist workstream.');
    for (const task of [fallbackCoordinator, fallbackBackend, fallbackArchitecture, fallbackHelper, fallbackSynthesis]) {
      assert.equal(task.status, 'completed', task.title + ' did not complete: ' + task.result);
    }
    const fallbackHelperAgent = fallbackCompleted.state?.agents?.find((item: { id: string }) => item.id === fallbackHelper.assignedAgentId);
    assert.equal(fallbackHelperAgent?.assignedModelId, helperModelId, 'Fallback Helper work must use the dedicated Helper-pool model.');
    assert.equal(fallbackSynthesisSawEvidence, true, 'Fallback synthesis must receive the completed specialist and Helper results.');
    assert.ok(fallbackCoordinatorCalls >= 2 && fallbackCoordinatorCalls % 2 === 0, 'The Coordinator must be nudged on each prose-only model attempt before deterministic fallback takes over.');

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
    for (let attempt = 0; attempt < 6; attempt += 1) {
      try { fs.rmSync(root, { recursive: true, force: true }); break; }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code ?? '') || attempt === 5) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
      }
    }
  }
});
