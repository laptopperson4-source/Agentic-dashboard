import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateUsageCost,
  classifyAgentActionSafety,
  computeObjectiveProgress,
  computeOverviewMetrics,
  evaluateSpendingAlerts,
  filterActivityEvents,
  filterAgentLogs,
  formatDonateAmount,
  formatTimestampWithSeconds,
  maskApiKey,
  normalizeSafetyPermissions,
  sortCredentialsByPriority,
  toPaystackMinorUnits,
  validatePaystackUrl,
  validateProviderBaseUrl,
} from './logic.ts';
import type {
  AgentLogEntry,
  DashboardSnapshot,
  PricingVersion,
  ProjectPermissionsSettings,
  ProviderCredential,
  TaskRecord,
  UsageRecord,
} from './types.ts';

test('maskApiKey never returns the full secret', () => {
  assert.equal(maskApiKey('sk-1234567890abcdef'), 'sk-••••••••cdef');
  assert.equal(maskApiKey('short'), '••••••••hort');
  assert.equal(maskApiKey('abc'), '••••');
  assert.equal(maskApiKey(''), '••••');
});

test('validateProviderBaseUrl allows public HTTPS and blocks private/metadata IPs', () => {
  const ok = validateProviderBaseUrl('https://api.openai.com/v1/');
  assert.equal(ok.valid, true);
  if (ok.valid) assert.equal(ok.normalized, 'https://api.openai.com/v1');

  assert.equal(validateProviderBaseUrl('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateProviderBaseUrl('http://10.0.0.5:8080/v1').valid, false);
  assert.equal(validateProviderBaseUrl('http://localhost:11434/v1').valid, false);
  assert.equal(validateProviderBaseUrl('http://localhost:11434/v1', { allowLoopback: true }).valid, true);
  assert.equal(validateProviderBaseUrl('ftp://example.com/v1').valid, false);
  assert.equal(validateProviderBaseUrl('https://user:pass@api.example.com/v1').valid, false);
});

test('calculateUsageCost uses latest pricing version and returns null when unpriced', () => {
  const pricing: PricingVersion[] = [
    {
      id: 'p1',
      provider: 'openai-compatible',
      modelId: 'model-a',
      version: 1,
      inputPerMillionUsd: 2,
      outputPerMillionUsd: 6,
      cachedInputPerMillionUsd: 1,
      currency: 'USD',
      sourceNote: 'v1',
      effectiveFrom: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'p2',
      provider: 'openai-compatible',
      modelId: 'model-a',
      version: 2,
      inputPerMillionUsd: 1,
      outputPerMillionUsd: 4,
      cachedInputPerMillionUsd: 0.5,
      currency: 'USD',
      sourceNote: 'v2',
      effectiveFrom: '2026-06-01T00:00:00Z',
      updatedAt: '2026-06-01T00:00:00Z',
    },
  ];

  const priced = calculateUsageCost(
    { provider: 'openai-compatible', modelId: 'model-a', inputTokens: 1_000_000, outputTokens: 500_000, cachedTokens: 500_000 },
    pricing,
  );
  // 500k uncached * $1/M = 0.50 + 500k cached * $0.5/M = 0.25 + 500k output * $4/M = 2.00 => 2.75
  assert.equal(priced.costUsd, 2.75);
  assert.equal(priced.pricingVersion?.version, 2);

  const unpriced = calculateUsageCost(
    { provider: 'groq', modelId: 'unknown', inputTokens: 500, outputTokens: 500 },
    pricing,
  );
  assert.equal(unpriced.costUsd, null);
  assert.equal(unpriced.pricingVersion, null);
});

test('computeObjectiveProgress reflects actual completed subtasks', () => {
  const base: Omit<TaskRecord, 'id' | 'status'> = {
    objectiveId: 'obj-1',
    title: 'Task',
    description: '',
    assignedAgentId: null,
    dependsOnTaskIds: [],
    requiredRole: null,
    inputTokens: 0,
    outputTokens: 0,
    lastError: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    completedAt: null,
  };
  const tasks: TaskRecord[] = [
    { ...base, id: 't1', status: 'completed' },
    { ...base, id: 't2', status: 'in-progress' },
    { ...base, id: 't3', status: 'queued' },
    { ...base, id: 't4', status: 'blocked' },
  ];
  const progress = computeObjectiveProgress(tasks, 'obj-1');
  assert.equal(progress.total, 4);
  assert.equal(progress.completed, 1);
  assert.equal(progress.ratio, 0.25);

  const empty = computeObjectiveProgress(tasks, 'obj-missing');
  assert.equal(empty.ratio, null);
});

test('sortCredentialsByPriority puts enabled lower-priority-number credentials first', () => {
  const mk = (id: string, name: string, enabled: boolean, priority: number): ProviderCredential => ({
    id,
    name,
    provider: 'groq',
    maskedKey: '••••1234',
    baseUrl: 'https://api.groq.com/openai/v1',
    enabled,
    priority,
    status: 'connected',
    lastVerifiedAt: null,
    lastSuccessAt: null,
    lastError: null,
    rateLimitHits: 0,
    failedRequests: 0,
    requestCount: 0,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  });
  const sorted = sortCredentialsByPriority([
    mk('c1', 'Disabled High', false, 1),
    mk('c2', 'Backup', true, 10),
    mk('c3', 'Primary', true, 2),
  ]);
  assert.deepEqual(sorted.map((c) => c.id), ['c3', 'c2', 'c1']);
});

test('filterActivityEvents matches agent, provider, type, and search query', () => {
  const events = [
    {
      id: 'e1',
      timestamp: '2026-01-01T00:00:00Z',
      type: 'agent.created' as const,
      severity: 'info' as const,
      summary: 'Spawned architect agent',
      detail: null,
      agentId: 'a1',
      provider: null,
      modelId: null,
      taskId: null,
      credentialId: null,
    },
    {
      id: 'e2',
      timestamp: '2026-01-01T00:01:00Z',
      type: 'provider.rate-limit' as const,
      severity: 'warning' as const,
      summary: 'Groq returned 429',
      detail: 'Retry after 2s',
      agentId: 'a2',
      provider: 'groq' as const,
      modelId: 'llama-3',
      taskId: 't1',
      credentialId: 'c1',
    },
  ];
  assert.equal(filterActivityEvents(events, { provider: 'groq' }).length, 1);
  assert.equal(filterActivityEvents(events, { agentId: 'a1' }).length, 1);
  assert.equal(filterActivityEvents(events, { search: '429' }).length, 1);
  assert.equal(filterActivityEvents(events, { type: 'task.completed' }).length, 0);
});

test('evaluateSpendingAlerts triggers threshold and tracks unpriced usage', () => {
  const now = new Date('2026-12-20T12:00:00Z');
  const usage: UsageRecord[] = [
    {
      id: 'u1',
      timestamp: '2026-12-20T08:00:00Z',
      provider: 'openai-compatible',
      credentialId: 'c1',
      modelId: 'm1',
      agentId: null,
      taskId: null,
      inputTokens: 1000,
      outputTokens: 500,
      cachedTokens: 0,
      totalTokens: 1500,
      costUsd: 8.5,
      costSource: 'locally-estimated',
      usageSource: 'provider-reported',
      latencyMs: 320,
      status: 'ok',
      errorMessage: null,
    },
    {
      id: 'u2',
      timestamp: '2026-12-20T09:00:00Z',
      provider: 'groq',
      credentialId: 'c2',
      modelId: 'm2',
      agentId: null,
      taskId: null,
      inputTokens: 500,
      outputTokens: 500,
      cachedTokens: 0,
      totalTokens: 1000,
      costUsd: null,
      costSource: 'unpriced',
      usageSource: 'locally-estimated',
      latencyMs: 120,
      status: 'ok',
      errorMessage: null,
    },
  ];
  const result = evaluateSpendingAlerts(
    usage,
    { dailyUsd: 10, monthlyUsd: 100, dailyTokens: 10000, alertThresholdPercent: 80 },
    now,
  );
  assert.equal(result.dailyUsdSpent, 8.5);
  assert.equal(result.dailyTokensSpent, 2500);
  assert.equal(result.unpricedRecords, 1);
  assert.equal(result.alerts.length, 1);
});

test('computeOverviewMetrics reports unconfigured on empty snapshot', () => {
  const empty: DashboardSnapshot = {
    schemaVersion: 1,
    onboardingCompleted: false,
    onboardingCompletedAt: null,
    credentials: [],
    models: [],
    agents: [],
    objectives: [],
    tasks: [],
    usage: [],
    pricing: [],
    activity: [],
    agentLogs: [],
    pendingApprovals: [],
    settings: {
      workspaceName: 'Agentic',
      projectRootPath: '/tmp',
      defaultLocalPort: 7331,
      runtime: {
        maxConcurrentAgents: 12,
        maxInstancesPerModel: 4,
        autoSpawn: true,
        autoRoleSwitch: true,
        persistentRecovery: true,
        idleRetirement: true,
        idleTimeoutMinutes: 15,
        requestTimeoutSeconds: 60,
        retryMaxAttempts: 3,
      },
      spendingLimits: { dailyUsd: null, monthlyUsd: null, dailyTokens: null, alertThresholdPercent: 80 },
      security: { bindLocalhostOnly: true, requireConfirmOnDelete: true, allowCustomLoopbackEndpoints: false },
      projectPermissions: {
        approvalMode: 'destructive-only',
        allowDestructiveWithoutApproval: false,
        allowFileReads: true,
        allowFileWrites: true,
        allowCommandExecution: false,
        allowDependencyInstall: false,
        allowGitOperations: false,
      },
      startup: { startWithWindows: false, windowsStartupConfigured: false, autoOpenBrowser: true, resumeTasksOnLaunch: true },
      logging: { level: 'info', retainDays: 30, includeProviderMetadata: true },
      dashboard: { compactDensity: false, relativeTimestamps: true, pauseLiveStreamWhenHidden: true },
      updates: { channel: 'stable', autoCheck: false, lastCheckedAt: null },
    },
    environment: {
      platform: 'linux',
      nodeVersion: 'v22',
      boundHost: '0.0.0.0',
      boundPort: 3000,
      targetLocalPort: 7331,
      credentialStorageBackend: 'local-encrypted-vault',
      credentialStorageLabel: 'Encrypted local vault',
      windowsStartupSupported: false,
      cliVersion: '0.1.0',
      persistencePath: 'data/agentic-state.json',
      lastSavedAt: null,
    },
    serverTime: '2026-12-20T00:00:00Z',
  };
  const m = computeOverviewMetrics(empty);
  assert.equal(m.runtimeHealth, 'unconfigured');
  assert.equal(m.activeAgents, 0);
  assert.equal(m.totalTokensConsumed, 0);
  assert.equal(m.connectedProviders, 0);
});

test('filterAgentLogs filters by agent, kind, task, search, order, and limit', () => {
  const entries: AgentLogEntry[] = [
    {
      id: 'l1',
      timestamp: '2026-12-20T10:00:01Z',
      agentId: 'agt_1',
      taskId: 'tsk_1',
      kind: 'thought',
      summary: 'Inspecting router setup',
      content: 'Need to check auth middleware order',
      metadata: null,
    },
    {
      id: 'l2',
      timestamp: '2026-12-20T10:00:05Z',
      agentId: 'agt_1',
      taskId: 'tsk_1',
      kind: 'message',
      summary: 'Reported findings',
      content: 'Found missing token validation in POST /login',
      metadata: { file: 'server.ts' },
    },
    {
      id: 'l3',
      timestamp: '2026-12-20T10:00:10Z',
      agentId: 'agt_2',
      taskId: null,
      kind: 'action',
      summary: 'Ran unit tests',
      content: 'npm test exited 0',
      metadata: null,
    },
  ];
  assert.equal(filterAgentLogs(entries, { agentId: 'agt_1' }).length, 2);
  assert.equal(filterAgentLogs(entries, { kind: 'message' })[0].id, 'l2');
  assert.equal(filterAgentLogs(entries, { search: 'server.ts' })[0].id, 'l2');
  assert.deepEqual(
    filterAgentLogs(entries, { agentId: 'agt_1', order: 'asc' }).map((e) => e.id),
    ['l1', 'l2'],
  );
  assert.deepEqual(
    filterAgentLogs(entries, { order: 'desc', limit: 1 }).map((e) => e.id),
    ['l3'],
  );
  assert.ok(formatTimestampWithSeconds('2026-12-20T10:00:05Z').includes('05'));
});

test('validatePaystackUrl allows only HTTPS Paystack domains without credentials', () => {
  assert.equal(validatePaystackUrl('https://paystack.shop/pay/agentic-systems').valid, true);
  assert.equal(validatePaystackUrl('https://checkout.paystack.com/abc123').valid, true);
  assert.equal(validatePaystackUrl('https://paystack.com/pay/agentic').valid, true);

  assert.equal(validatePaystackUrl('http://paystack.com/pay/agentic').valid, false);
  assert.equal(validatePaystackUrl('javascript:alert(1)').valid, false);
  assert.equal(validatePaystackUrl('https://evil-paystack.com/pay/x').valid, false);
  assert.equal(validatePaystackUrl('https://paystack.com.evil.com/pay/x').valid, false);
  assert.equal(validatePaystackUrl('https://user:pass@paystack.com/pay/x').valid, false);
  assert.equal(validatePaystackUrl('').valid, false);
});

test('toPaystackMinorUnits enforces currency minimums and converts safely', () => {
  const okNgn = toPaystackMinorUnits(2500.5, 'NGN');
  assert.deepEqual(okNgn, { valid: true, amountMinor: 250050 });
  const okUsd = toPaystackMinorUnits(5, 'USD');
  assert.deepEqual(okUsd, { valid: true, amountMinor: 500 });

  assert.equal(toPaystackMinorUnits(50, 'NGN').valid, false);
  assert.equal(toPaystackMinorUnits(0, 'USD').valid, false);
  assert.equal(toPaystackMinorUnits(-10, 'USD').valid, false);
  assert.equal(toPaystackMinorUnits(Number.NaN, 'USD').valid, false);
  assert.equal(formatDonateAmount(5000, 'NGN'), '₦5,000');
  assert.equal(formatDonateAmount(12.5, 'USD'), '$12.50');
});

test('normalizeSafetyPermissions keeps approvalMode and allowDestructiveWithoutApproval synchronized', () => {
  const base: ProjectPermissionsSettings = {
    approvalMode: 'destructive-only',
    allowDestructiveWithoutApproval: false,
    allowFileReads: true,
    allowFileWrites: true,
    allowCommandExecution: true,
    allowDependencyInstall: false,
    allowGitOperations: false,
  };

  const toAutonomous = normalizeSafetyPermissions(base, { allowDestructiveWithoutApproval: true });
  assert.equal(toAutonomous.approvalMode, 'autonomous');
  assert.equal(toAutonomous.allowDestructiveWithoutApproval, true);

  const backToDestructiveOnly = normalizeSafetyPermissions(toAutonomous, {
    allowDestructiveWithoutApproval: false,
  });
  assert.equal(backToDestructiveOnly.approvalMode, 'destructive-only');
  assert.equal(backToDestructiveOnly.allowDestructiveWithoutApproval, false);

  const toAlways = normalizeSafetyPermissions(toAutonomous, { approvalMode: 'always' });
  assert.equal(toAlways.approvalMode, 'always');
  assert.equal(toAlways.allowDestructiveWithoutApproval, false);
});

test('classifyAgentActionSafety enforces approval modes and capability permissions', () => {
  const base: ProjectPermissionsSettings = {
    approvalMode: 'destructive-only',
    allowDestructiveWithoutApproval: false,
    allowFileReads: true,
    allowFileWrites: true,
    allowCommandExecution: true,
    allowDependencyInstall: true,
    allowGitOperations: true,
  };

  const readUnderDestructiveOnly = classifyAgentActionSafety({ name: 'read_file', path: 'src/App.tsx' }, base);
  assert.equal(readUnderDestructiveOnly.permitted, true);
  assert.equal(readUnderDestructiveOnly.destructive, false);
  assert.equal(readUnderDestructiveOnly.requiresApproval, false);

  for (const name of ['web_search', 'open_web', 'watch_video']) {
    const researchAction = classifyAgentActionSafety({ name, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', query: 'agent orchestration' }, base);
    assert.equal(researchAction.permitted, true);
    assert.equal(researchAction.destructive, false);
    assert.equal(researchAction.requiresApproval, false);
  }

  const writeUnderDestructiveOnly = classifyAgentActionSafety({ name: 'write_file', path: 'src/App.tsx' }, base);
  assert.equal(writeUnderDestructiveOnly.permitted, true);
  assert.equal(writeUnderDestructiveOnly.destructive, true);
  assert.equal(writeUnderDestructiveOnly.requiresApproval, true);

  const alwaysMode: ProjectPermissionsSettings = { ...base, approvalMode: 'always' };
  assert.equal(classifyAgentActionSafety({ name: 'read_file', path: 'src/App.tsx' }, alwaysMode).requiresApproval, true);
  assert.equal(classifyAgentActionSafety({ name: 'watch_video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, alwaysMode).requiresApproval, true);
  assert.equal(
    classifyAgentActionSafety({ name: 'run_command', command: 'git-status' }, alwaysMode).requiresApproval,
    true,
  );

  const autonomousMode: ProjectPermissionsSettings = {
    ...base,
    approvalMode: 'autonomous',
    allowDestructiveWithoutApproval: true,
  };
  assert.equal(
    classifyAgentActionSafety({ name: 'write_file', path: 'src/App.tsx' }, autonomousMode).requiresApproval,
    false,
  );
  assert.equal(
    classifyAgentActionSafety({ name: 'run_command', command: 'project-build' }, autonomousMode).requiresApproval,
    false,
  );

  const writesDisabled: ProjectPermissionsSettings = { ...autonomousMode, allowFileWrites: false };
  const blockedWrite = classifyAgentActionSafety({ name: 'write_file', path: 'src/App.tsx' }, writesDisabled);
  assert.equal(blockedWrite.permitted, false);
  assert.ok(blockedWrite.blockedReason);

  const readsDisabled = { ...base, allowFileReads: false };
  assert.equal(classifyAgentActionSafety({ name: 'web_search', query: 'agent orchestration' }, readsDisabled).permitted, false);
  assert.equal(classifyAgentActionSafety({ name: 'watch_video', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, readsDisabled).permitted, false);
});

