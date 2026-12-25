import { buildId } from './server/build-id.ts';
import { checkFolder, inFolder, projectRoot } from './server/workspace.ts';
import { runFileRequest } from './server/file-requests.ts';
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import express, { type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  ALL_AGENT_LOG_KINDS,
  ALL_AGENT_ROLES,
  ALL_AGENT_STATUSES,
  ALL_CAPABILITIES,
  DONATE_CURRENCIES,
  PROVIDER_CATALOG,
  type AgentInstance,
  type AgentLogKind,
  type AgentRole,
  type AgentStatus,
  type DonateConfig,
  type DonateCurrency,
  type ModelCapability,
  type ModelRecord,
  type ObjectiveRecord,
  type PricingVersion,
  type ProviderCredential,
  type ProviderKind,
  type TaskRecord,
  type TaskStatus,
} from './src/shared/types.ts';
import {
  calculateUsageCost,
  filterAgentLogs,
  maskApiKey,
  normalizeSafetyPermissions,
  toPaystackMinorUnits,
  validatePaystackUrl,
  validateProviderBaseUrl,
} from './src/shared/logic.ts';
import { store } from './server/store.ts';
import { deleteSecret, getSecret, setSecret } from './server/vault.ts';
import { runAgentCompletionCall, runObjectiveDecompositionCall, verifyAndDiscoverProvider, type ProviderMessagePart } from './server/providers.ts';
import { prepareProjectMedia } from './server/media-perception.ts';
import { agentRuntime } from './server/runtime.ts';
import {
  installAgentSkillDependencies,
  installSkillFromGitHub,
  listAgentSkills,
  readAgentSkill,
  readAgentSkillResource,
  runAgentSkillScript,
} from './server/skills.ts';
import { listProjectFiles, readProjectFile, runProjectCommand, writeProjectFile } from './server/project-executor.ts';
import { searchWeb, openWeb, downloadWeb } from './server/web.ts';
import { isSuperseded } from './server/completion-evidence.ts';
import { getObjectiveStatus, getRetryBudget, validatePlanDependencyIndexes, validateTaskDependencies } from './server/collaboration.ts';
import { isModelEligibleForRole, detachIneligibleAgents, ineligibleModelMessage, normalizeModelRoleAssignments } from './server/model-routing.ts';
import { isModelEligibleForRole as isModelEligibleForAssignedRole } from './src/shared/model-role-eligibility.ts';

const providerKindSchema = z.enum([
  'openai-compatible',
  'google-gemini',
  'groq',
  'openrouter',
  'nvidia-nim',
  'cloudflare-ai',
  'custom',
]);

const capabilitySchema = z.enum(ALL_CAPABILITIES.map((c) => c.id) as [ModelCapability, ...ModelCapability[]]);
const roleSchema = z.enum(ALL_AGENT_ROLES.map((r) => r.id) as [AgentRole, ...AgentRole[]]);
const modelAssignedRoleSchema = z.union([roleSchema, z.literal('helper')]);
const agentStatusSchema = z.enum(ALL_AGENT_STATUSES.map((s) => s.id) as [AgentStatus, ...AgentStatus[]]);
const agentLogKindSchema = z.enum(ALL_AGENT_LOG_KINDS.map((k) => k.id) as [AgentLogKind, ...AgentLogKind[]]);
const taskStatusSchema = z.enum(['queued', 'in-progress', 'blocked', 'completed', 'failed']);
const donateCurrencySchema = z.enum(DONATE_CURRENCIES.map((c) => c.code) as [DonateCurrency, ...DonateCurrency[]]);
const donateInitSchema = z.object({
  amount: z.number().finite().positive('Enter a valid donation amount.'),
  currency: donateCurrencySchema,
  email: z.string().trim().email('Enter a valid email address for the Paystack receipt.').max(254),
});

const createCredentialSchema = z.object({
  provider: providerKindSchema,
  name: z.string().trim().min(1, 'Credential name is required.').max(100),
  apiKey: z.string().trim().min(1, 'API key is required.').max(512),
  baseUrl: z.string().trim().max(512).optional().default(''),
  priority: z.number().int().min(1).max(1000).optional().default(10),
  enabled: z.boolean().optional().default(true),
  verifyNow: z.boolean().optional().default(true),
});

const updateCredentialSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(1).max(1000).optional(),
  baseUrl: z.string().trim().max(512).optional(),
  apiKey: z.string().trim().min(1).max(512).optional(),
});

const createModelSchema = z.object({
  modelId: z.string().trim().min(1, 'Model ID is required.').max(200),
  displayName: z.string().trim().min(1).max(200).optional(),
  provider: providerKindSchema,
  credentialId: z.string().trim().min(1, 'Select a credential.'),
  capabilities: z.array(capabilitySchema).optional().default([]),
  contextWindow: z.number().int().positive().max(100_000_000).nullable().optional().default(null),
  preferredRoles: z.array(roleSchema).optional().default([]),
  priority: z.number().int().min(1).max(1000).optional().default(10),
  fallbackModelId: z.string().trim().nullable().optional().default(null),
  enabled: z.boolean().optional().default(true),
});

const updateModelSchema = z.object({
  displayName: z.string().trim().min(1).max(200).optional(),
  enabled: z.boolean().optional(),
  capabilities: z.array(capabilitySchema).optional(),
  preferredRoles: z.array(roleSchema).optional(),
  assignedRole: modelAssignedRoleSchema.nullable().optional(),
  priority: z.number().int().min(1).max(1000).optional(),
  fallbackModelId: z.string().trim().nullable().optional(),
  contextWindow: z.number().int().positive().max(100_000_000).nullable().optional(),
});

const createAgentSchema = z.object({
  name: z.string().trim().min(1, 'Agent name is required.').max(80),
  role: roleSchema,
  assignedModelId: z.string().trim().nullable().optional().default(null),
  status: agentStatusSchema.optional().default('idle'),
  initialAction: z.string().trim().max(200).optional().default('Awaiting objective assignment'),
});

const updateAgentSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  role: roleSchema.optional(),
  assignedModelId: z.string().trim().nullable().optional(),
  status: agentStatusSchema.optional(),
  paused: z.boolean().optional(),
  lastAction: z.string().trim().max(240).optional(),
});

const createAgentLogSchema = z.object({
  kind: agentLogKindSchema,
  summary: z.string().trim().min(1, 'Log summary is required.').max(240),
  content: z.string().max(20_000).nullable().optional().default(null),
  taskId: z.string().trim().nullable().optional().default(null),
  metadata: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
    .nullable()
    .optional()
    .default(null),
});

const createTaskSchema = z.object({
  projectRoot: z.string().trim().max(2000).optional(),
  title: z.string().trim().min(1, 'Task title is required.').max(160),
  description: z.string().trim().max(2000).optional().default(''),
  objectiveId: z.string().trim().nullable().optional().default(null),
  assignedAgentId: z.string().trim().nullable().optional().default(null),
  dependsOnTaskIds: z.array(z.string().trim()).optional().default([]),
  requiredRole: roleSchema.nullable().optional().default(null),
  status: taskStatusSchema.optional().default('queued'),
});

const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  status: taskStatusSchema.optional(),
  assignedAgentId: z.string().trim().nullable().optional(),
  dependsOnTaskIds: z.array(z.string().trim()).optional(),
  requiredRole: roleSchema.nullable().optional(),
  lastError: z.string().trim().max(500).nullable().optional(),
});

const createObjectiveSchema = z.object({
  projectRoot: z.string().trim().max(2000).optional(),
  title: z.string().trim().min(1, 'Objective title is required.').max(180),
  description: z.string().trim().max(3000).optional().default(''),
  coordinatorAgentId: z.string().trim().nullable().optional().default(null),
  decomposeWithModelId: z.string().trim().nullable().optional().default(null),
  manualTasks: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(160),
        description: z.string().trim().max(1000).optional().default(''),
        requiredRole: roleSchema.nullable().optional().default(null),
      }),
    )
    .optional()
    .default([]),
});

const upsertPricingSchema = z.object({
  provider: providerKindSchema,
  modelId: z.string().trim().min(1, 'Model ID is required.').max(200),
  inputPerMillionUsd: z.number().min(0).max(100_000),
  outputPerMillionUsd: z.number().min(0).max(100_000),
  cachedInputPerMillionUsd: z.number().min(0).max(100_000).nullable().optional().default(null),
  sourceNote: z.string().trim().min(1, 'Source note is required.').max(240),
});

const runtimeSettingsSchema = z.object({
  maxConcurrentAgents: z.number().int().min(1).max(256),
  maxInstancesPerModel: z.number().int().min(1).max(128),
  autoSpawn: z.boolean(),
  autoRoleSwitch: z.boolean(),
  persistentRecovery: z.boolean(),
  idleRetirement: z.boolean(),
  idleTimeoutMinutes: z.number().int().min(1).max(1440).optional().default(15),
  requestTimeoutSeconds: z.number().int().min(5).max(600).optional().default(60),
  retryMaxAttempts: z.number().int().min(0).max(10).optional().default(3),
});

const appSettingsPatchSchema = z.object({
  workspaceName: z.string().trim().min(1).max(100).optional(),
  projectRootPath: z.string().trim().min(1).max(500).optional(),
  defaultLocalPort: z.number().int().min(1024).max(65535).optional(),
  runtime: runtimeSettingsSchema.partial().optional(),
  spendingLimits: z
    .object({
      dailyUsd: z.number().min(0).max(1_000_000).nullable().optional(),
      monthlyUsd: z.number().min(0).max(10_000_000).nullable().optional(),
      dailyTokens: z.number().int().min(0).max(100_000_000_000).nullable().optional(),
      alertThresholdPercent: z.number().int().min(1).max(100).optional(),
    })
    .optional(),
  security: z
    .object({
      bindLocalhostOnly: z.boolean().optional(),
      requireConfirmOnDelete: z.boolean().optional(),
      allowCustomLoopbackEndpoints: z.boolean().optional(),
    })
    .optional(),
  projectPermissions: z
    .object({
      approvalMode: z.enum(['always', 'destructive-only', 'autonomous']).optional(),
      allowDestructiveWithoutApproval: z.boolean().optional(),
      allowFileReads: z.boolean().optional(),
      allowFileWrites: z.boolean().optional(),
      allowCommandExecution: z.boolean().optional(),
      allowDependencyInstall: z.boolean().optional(),
      allowGitOperations: z.boolean().optional(),
    })
    .optional(),
  startup: z
    .object({
      startWithWindows: z.boolean().optional(),
      autoOpenBrowser: z.boolean().optional(),
      resumeTasksOnLaunch: z.boolean().optional(),
    })
    .optional(),
  logging: z
    .object({
      level: z.enum(['error', 'warn', 'info', 'debug']).optional(),
      retainDays: z.number().int().min(1).max(365).optional(),
      includeProviderMetadata: z.boolean().optional(),
    })
    .optional(),
  dashboard: z
    .object({
      compactDensity: z.boolean().optional(),
      relativeTimestamps: z.boolean().optional(),
      pauseLiveStreamWhenHidden: z.boolean().optional(),
    })
    .optional(),
  updates: z
    .object({
      channel: z.enum(['stable', 'beta']).optional(),
      autoCheck: z.boolean().optional(),
    })
    .optional(),
});

function resolveProviderBaseUrl(provider: ProviderKind, provided: string): string {
  if (provided.trim()) return provided.trim();
  const meta = PROVIDER_CATALOG.find((p) => p.kind === provider);
  return meta?.defaultBaseUrl ?? '';
}

function getParamId(req: Request): string {
  const raw = req.params.id;
  return Array.isArray(raw) ? raw[0] : raw;
}

function mergeDiscoveredModels(
  credential: ProviderCredential,
  discovered: Awaited<ReturnType<typeof verifyAndDiscoverProvider>>['models'],
): number {
  const state = store.getState();
  const now = new Date().toISOString();
  let added = 0;

  for (const item of discovered) {
    const existing = state.models.find(
      (m) => m.credentialId === credential.id && m.modelId === item.modelId,
    );
    if (existing) {
      existing.available = true;
      existing.displayName = item.displayName || existing.displayName;
      if (item.contextWindow !== null) existing.contextWindow = item.contextWindow;
      if (existing.capabilitiesSource !== 'user-configured' && item.capabilities.length > 0) {
        existing.capabilities = item.capabilities;
        existing.capabilitiesSource = item.capabilitiesSource;
      }
      if (!isModelEligibleForRole(existing, 'developer')) existing.assignedRole = null;
      existing.healthStatus = 'healthy';
      existing.lastCheckedAt = now;
      existing.lastError = null;
      existing.updatedAt = now;
    } else {
      const record: ModelRecord = {
        id: `mdl_${crypto.randomUUID().slice(0, 12)}`,
        modelId: item.modelId,
        displayName: item.displayName || item.modelId,
        provider: credential.provider,
        credentialId: credential.id,
        enabled: true,
        isCustom: false,
        available: true,
        capabilities: item.capabilities,
        capabilitiesSource: item.capabilitiesSource,
        contextWindow: item.contextWindow,
        preferredRoles: [],
        assignedRole: null,
        roleAssignmentSource: 'automatic',
        priority: 10,
        fallbackModelId: null,
        healthStatus: 'healthy',
        lastCheckedAt: now,
        lastError: null,
        createdAt: now,
        updatedAt: now,
      };
      record.assignedRole = null;
      record.roleAssignmentSource = 'automatic';
      state.models.push(record);
      added += 1;
    }
  }
  normalizeModelRoleAssignments(state.models);
  return added;
}

function parseDecomposedTasks(text: string): Array<{
  title: string;
  description: string;
  requiredRole: AgentRole | null;
  dependsOnIndexes: number[];
}> {
  const trimmed = text.trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const parsed = JSON.parse(candidate) as unknown;
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 30) {
    throw new Error('Decomposition must return an array containing between 1 and 30 tasks.');
  }
  const validRoles = new Set<string>(ALL_AGENT_ROLES.map((r) => r.id));
  return parsed.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Task ' + (index + 1) + ' must be an object.');
    const value = row as Record<string, unknown>;
    const title = typeof value.title === 'string' ? value.title.trim().slice(0, 160) : '';
    if (!title) throw new Error('Task ' + (index + 1) + ' is missing a title.');
    const dependsOnIndexes = Array.isArray(value.dependsOnIndexes) ? value.dependsOnIndexes.map((dependency) => {
      if (typeof dependency !== 'number' || !Number.isInteger(dependency)) {
        throw new Error('Task ' + (index + 1) + ' contains a non-integer dependency index.');
      }
      return dependency;
    }) : [];
    const dependencyError = validatePlanDependencyIndexes(parsed.length, index, dependsOnIndexes);
    if (dependencyError) throw new Error('Task ' + (index + 1) + ': ' + dependencyError);
    return {
      title,
      description: typeof value.description === 'string' ? value.description.trim().slice(0, 1500) : '',
      requiredRole: typeof value.requiredRole === 'string' && validRoles.has(value.requiredRole) ? value.requiredRole as AgentRole : null,
      dependsOnIndexes,
    };
  });
}


type ObjectivePlanItem = ReturnType<typeof parseDecomposedTasks>[number];

async function decomposeObjectiveWithFallback(
  title: string,
  description: string,
  preferredModelId: string | null,
): Promise<{ items: ObjectivePlanItem[]; modelId: string | null; error: string | null }> {
  const state = store.getState();
  const candidates = state.models
    .filter((model) => model.enabled && model.available && model.healthStatus !== 'unreachable' && isModelEligibleForRole(model, 'coordinator'))
    .sort((a, b) => {
      if (a.id === preferredModelId) return -1;
      if (b.id === preferredModelId) return 1;
      return a.priority - b.priority;
    })
    .slice(0, 4);
  let lastError = 'No enabled, available model with a usable credential is available for objective decomposition.';

  for (const model of candidates) {
    const credential = state.credentials.find((item) => item.id === model.credentialId && item.enabled);
    const secret = credential ? getSecret(credential.id) : null;
    if (!credential || !secret) continue;

    const call = await runObjectiveDecompositionCall({
      provider: credential.provider,
      apiKey: secret,
      baseUrl: credential.baseUrl,
      modelId: model.modelId,
      objectiveTitle: title,
      objectiveDescription: description,
      allowLoopback: state.settings.security.allowCustomLoopbackEndpoints,
      timeoutMs: state.settings.runtime.requestTimeoutSeconds * 1000,
    });
    credential.requestCount += 1;
    credential.updatedAt = new Date().toISOString();

    let items: ObjectivePlanItem[] = [];
    let failure: string | null = null;
    if (call.ok && call.text) {
      try {
        items = parseDecomposedTasks(call.text);
      } catch (error) {
        failure = error instanceof Error ? error.message : 'Model returned an invalid task plan.';
      }
    } else {
      failure = call.error ?? 'Provider returned no decomposition output.';
    }

    const costUsd = calculateUsageCost({
      provider: credential.provider,
      modelId: model.modelId,
      inputTokens: call.inputTokens,
      outputTokens: call.outputTokens,
      cachedTokens: call.cachedTokens,
    }, state.pricing).costUsd;

    if (items.length > 0 && !failure) {
      credential.lastSuccessAt = new Date().toISOString();
      credential.status = 'connected';
      credential.lastError = null;
      model.healthStatus = 'healthy';
      model.lastCheckedAt = new Date().toISOString();
      model.lastError = null;
      store.recordUsage({
        provider: credential.provider, credentialId: credential.id, modelId: model.modelId,
        agentId: null, taskId: null, inputTokens: call.inputTokens, outputTokens: call.outputTokens,
        cachedTokens: call.cachedTokens, totalTokens: call.inputTokens + call.outputTokens,
        costUsd, costSource: costUsd === null ? 'unpriced' : call.usageSource,
        usageSource: call.usageSource, latencyMs: call.latencyMs, status: 'ok', errorMessage: null,
      });
      store.commit();
      return { items, modelId: model.id, error: null };
    }

    lastError = failure ?? 'Model response did not contain a valid task plan.';
    if (!call.ok) {
      if (call.rateLimited) {
        credential.rateLimitHits += 1;
        credential.status = 'rate-limited';
      } else {
        credential.failedRequests += 1;
        credential.status = 'error';
      }
      credential.lastError = lastError;
      model.healthStatus = call.rateLimited ? 'degraded' : 'unreachable';
    } else {
      model.healthStatus = 'degraded';
      model.lastError = lastError;
    }
    store.recordUsage({
      provider: credential.provider, credentialId: credential.id, modelId: model.modelId,
      agentId: null, taskId: null, inputTokens: call.inputTokens, outputTokens: call.outputTokens,
      cachedTokens: call.cachedTokens, totalTokens: call.inputTokens + call.outputTokens,
      costUsd, costSource: costUsd === null ? 'unpriced' : call.usageSource,
      usageSource: call.usageSource, latencyMs: call.latencyMs, status: 'error', errorMessage: lastError,
    });
    store.recordActivity({
      type: call.rateLimited ? 'provider.rate-limit' : 'provider.error',
      severity: 'warning',
      summary: 'Objective decomposition failed via ' + model.displayName + '; trying another model',
      detail: lastError,
      provider: credential.provider,
      modelId: model.modelId,
      credentialId: credential.id,
    });
    store.commit();
  }

  return { items: [], modelId: null, error: lastError };
}

async function startServer(): Promise<void> {
  const bindLocalhostOnly = store.getState().settings.security.bindLocalhostOnly;
  const host = process.env.HOST?.trim() || (bindLocalhostOnly ? '127.0.0.1' : '0.0.0.0');
  const isLoopbackHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const remoteApiToken = process.env.AGENTIC_API_TOKEN?.trim();

  if (bindLocalhostOnly && !isLoopbackHost) {
    throw new Error('HOST cannot expose Agentic beyond localhost while bindLocalhostOnly is enabled.');
  }
  if (!isLoopbackHost && (!remoteApiToken || remoteApiToken.length < 32)) {
    throw new Error('Remote binding requires AGENTIC_API_TOKEN with at least 32 characters.');
  }

  const app = express();
  let serverInstance: ReturnType<typeof app.listen> | null = null;
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', (req, res, next) => {
    if (isLoopbackHost || req.path === '/health') {
      next();
      return;
    }
    const authorization = req.get('authorization') ?? '';
    const supplied = (authorization.startsWith('Bearer ') ? authorization.slice(7) : '') || req.get('x-agentic-token') || '';
    const suppliedBuffer = Buffer.from(supplied);
    const expectedBuffer = Buffer.from(remoteApiToken ?? '');
    if (suppliedBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)) {
      res.status(401).json({ error: 'A valid Agentic API token is required.' });
      return;
    }
    next();
  });

  const startedBuild = buildId(path.dirname(fileURLToPath(import.meta.url)));
  // Lets a newer launcher replace this server. The custom header blocks cross-site browser requests.
  app.post('/api/shutdown', (req, res) => {
    if (!isLocalProjectRequest(req) || req.get('x-agentic-launcher') !== '1') { res.status(403).json({ ok: false }); return; }
    res.json({ ok: true });
    setTimeout(() => process.exit(0), 200);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ build: startedBuild, ok: true, serverTime: new Date().toISOString(), runtime: 'agent-runtime-enabled' });
  });

  app.get('/api/runtime', (_req, res) => {
    const state = store.getState();
    res.json({ running: true, dispatchPaused: agentRuntime.isDispatchPaused(), queuedTasks: state.tasks.filter(t => t.status === 'queued').length, activeTasks: state.tasks.filter(t => t.status === 'in-progress').length, activeAgents: state.agents.filter(a => a.status !== 'idle' && a.status !== 'offline' && a.status !== 'retiring').length, settings: state.settings.runtime });
  });

  app.post('/api/runtime/reset', (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Runtime reset is restricted to local requests.' }); return; }
    res.json({ ...agentRuntime.resetRuntimeActivity(), snapshot: store.getSnapshot() });
  });
  app.post('/api/tasks/pause-all', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Task controls are restricted to local requests.' }); return; }
    res.json({ ok: true, ...await agentRuntime.pauseAllTasks(), snapshot: store.getSnapshot() });
  });
  app.post('/api/tasks/resume-all', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Task controls are restricted to local requests.' }); return; }
    res.json({ ok: true, ...await agentRuntime.resumeAllTasks(), snapshot: store.getSnapshot() });
  });
  app.delete('/api/tasks', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Task deletion is restricted to local requests.' }); return; }
    res.json({ ok: true, ...await agentRuntime.deleteAllTasks(), snapshot: store.getSnapshot() });
  });
  app.post('/api/tasks/:id/pause', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Task controls are restricted to local requests.' }); return; }
    const result = await agentRuntime.pauseTask(getParamId(req)); res.status(result.updated ? 200 : 409).json({ ok: result.updated, ...result, snapshot: store.getSnapshot() });
  });
  app.post('/api/tasks/:id/resume', (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Task controls are restricted to local requests.' }); return; }
    const result = agentRuntime.resumeTask(getParamId(req)); res.status(result.updated ? 200 : 409).json({ ok: result.updated, ...result, snapshot: store.getSnapshot() });
  });
  app.post('/api/runtime/pause', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Runtime controls are restricted to local requests.' }); return; }
    const result = await agentRuntime.pauseAllTasks();
    res.json({ dispatchPaused: true, ...result, snapshot: store.getSnapshot() });
  });

  app.post('/api/runtime/resume', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Runtime controls are restricted to local requests.' }); return; }
    const result = await agentRuntime.resumeAllTasks();
    res.json({ dispatchPaused: false, ...result, snapshot: store.getSnapshot() });
  });

  app.post('/api/runtime/restart', (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Runtime restart is restricted to local requests.' }); return; }
    try {
      agentRuntime.prepareForProcessRestart();
      store.recordActivity({ type: 'config.updated', summary: 'Agentic process restart requested' });
      store.commit();
      res.json({ restarting: true });
      res.once('finish', () => {
        serverInstance?.close(() => {
          const entry = process.argv[1];
          if (!entry) {
            console.error('Runtime restart failed: server entry point could not be resolved.');
            return;
          }
          const child = spawn(process.execPath, [...process.execArgv, entry], {
            cwd: process.cwd(),
            env: process.env,
            detached: true,
            stdio: 'ignore',
          });
          child.once('error', (error) => console.error('Runtime restart failed:', error.message));
          child.unref();
          setTimeout(() => process.exit(0), 150);
        });
        serverInstance?.closeAllConnections();
      });
    } catch (error) {
      res.status(409).json({ error: error instanceof Error ? error.message : 'Runtime restart was blocked.' });
    }
  });

  app.get('/api/state', (_req, res) => {
    res.json(store.getSnapshot());
  });

  app.get('/api/events', (_req, res) => {
    store.attachSseClient(res);
  });

  // Onboarding
  app.post('/api/onboarding/complete', (req, res) => {
    const parsed = runtimeSettingsSchema.safeParse(req.body?.runtime);
    const state = store.getState();
    if (parsed.success) {
      state.settings.runtime = {
        ...state.settings.runtime,
        ...parsed.data,
      };
    }
    state.onboardingCompleted = true;
    state.onboardingCompletedAt = new Date().toISOString();
    store.recordActivity({
      type: 'onboarding.completed',
      summary: 'Completed initial Agentic Systems setup',
      detail: `Runtime configured for up to ${state.settings.runtime.maxConcurrentAgents} concurrent agents and ${state.settings.runtime.maxInstancesPerModel} instances per model.`,
    });
    store.commit();
    res.json(store.getSnapshot());
  });

  app.post('/api/onboarding/reset', (_req, res) => {
    const state = store.getState();
    state.onboardingCompleted = false;
    store.recordActivity({
      type: 'config.updated',
      summary: 'Re-opened setup wizard from Settings',
    });
    store.commit();
    res.json(store.getSnapshot());
  });

  // Credentials
  app.post('/api/credentials', async (req, res) => {
    const parsed = createCredentialSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credential payload.' });
      return;
    }
    const { provider, name, apiKey, priority, enabled, verifyNow } = parsed.data;
    const state = store.getState();
    const rawBaseUrl = resolveProviderBaseUrl(provider, parsed.data.baseUrl);
    const checkedUrl = validateProviderBaseUrl(rawBaseUrl, {
      allowLoopback: state.settings.security.allowCustomLoopbackEndpoints,
    });
    if (!checkedUrl.valid) {
      res.status(400).json({ error: checkedUrl.error });
      return;
    }

    const now = new Date().toISOString();
    const id = `cred_${crypto.randomUUID().slice(0, 12)}`;
    setSecret(id, apiKey);

    const credential: ProviderCredential = {
      id,
      provider,
      name,
      maskedKey: maskApiKey(apiKey),
      baseUrl: checkedUrl.normalized,
      enabled,
      priority,
      status: enabled ? 'unverified' : 'disabled',
      lastVerifiedAt: null,
      lastSuccessAt: null,
      lastError: null,
      rateLimitHits: 0,
      failedRequests: 0,
      requestCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    state.credentials.push(credential);
    store.recordActivity({
      type: 'credential.created',
      summary: `Added credential "${name}"`,
      detail: `Provider: ${provider} · Key masked as ${credential.maskedKey}`,
      provider,
      credentialId: id,
    });

    let verification: { ok: boolean; error: string | null; modelsAdded: number; latencyMs: number } | null = null;
    if (verifyNow && enabled) {
      const result = await verifyAndDiscoverProvider({
        provider,
        apiKey,
        baseUrl: checkedUrl.normalized,
        allowLoopback: state.settings.security.allowCustomLoopbackEndpoints,
      });
      credential.lastVerifiedAt = new Date().toISOString();
      credential.requestCount += 1;
      let modelsAdded = 0;
      if (result.ok) {
        credential.status = 'connected';
        credential.lastSuccessAt = credential.lastVerifiedAt;
        credential.lastError = null;
        modelsAdded = mergeDiscoveredModels(credential, result.models);
        store.recordActivity({
          type: 'credential.verified',
          summary: `Verified "${name}" (${result.latencyMs}ms)`,
          detail: `${result.models.length} models returned · ${modelsAdded} new added.`,
          provider,
          credentialId: id,
        });
      } else {
        credential.status = result.rateLimited ? 'rate-limited' : 'error';
        credential.lastError = result.error;
        if (result.rateLimited) credential.rateLimitHits += 1;
        else credential.failedRequests += 1;
        store.recordActivity({
          type: result.rateLimited ? 'provider.rate-limit' : 'provider.error',
          severity: result.rateLimited ? 'warning' : 'error',
          summary: `Verification failed for "${name}"`,
          detail: result.error,
          provider,
          credentialId: id,
        });
      }
      verification = { ok: result.ok, error: result.error, modelsAdded, latencyMs: result.latencyMs };
    }

    store.commit();
    res.status(201).json({ credential, verification, snapshot: store.getSnapshot() });
  });

  app.patch('/api/credentials/:id', (req, res) => {
    const parsed = updateCredentialSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update payload.' });
      return;
    }
    const state = store.getState();
    const credential = state.credentials.find((c) => c.id === getParamId(req));
    if (!credential) {
      res.status(404).json({ error: 'Credential not found.' });
      return;
    }

    if (parsed.data.baseUrl !== undefined) {
      const checked = validateProviderBaseUrl(parsed.data.baseUrl, {
        allowLoopback: state.settings.security.allowCustomLoopbackEndpoints,
      });
      if (!checked.valid) {
        res.status(400).json({ error: checked.error });
        return;
      }
      credential.baseUrl = checked.normalized;
    }
    if (parsed.data.name !== undefined) credential.name = parsed.data.name;
    if (parsed.data.priority !== undefined) credential.priority = parsed.data.priority;
    if (parsed.data.enabled !== undefined) {
      credential.enabled = parsed.data.enabled;
      if (!parsed.data.enabled) credential.status = 'disabled';
      else if (credential.status === 'disabled') credential.status = credential.lastSuccessAt ? 'connected' : 'unverified';
    }
    if (parsed.data.apiKey !== undefined) {
      setSecret(credential.id, parsed.data.apiKey);
      credential.maskedKey = maskApiKey(parsed.data.apiKey);
      credential.status = 'unverified';
      credential.lastError = null;
    }
    credential.updatedAt = new Date().toISOString();

    store.recordActivity({
      type: 'credential.updated',
      summary: `Updated credential "${credential.name}"`,
      provider: credential.provider,
      credentialId: credential.id,
    });
    store.commit();
    res.json({ credential, snapshot: store.getSnapshot() });
  });

  app.post('/api/credentials/:id/verify', async (req, res) => {
    const state = store.getState();
    const credential = state.credentials.find((c) => c.id === getParamId(req));
    if (!credential) {
      res.status(404).json({ error: 'Credential not found.' });
      return;
    }
    const apiKey = getSecret(credential.id);
    if (!apiKey) {
      credential.status = 'error';
      credential.lastError = 'Stored secret could not be retrieved from the local vault.';
      credential.updatedAt = new Date().toISOString();
      store.recordActivity({
        type: 'provider.error',
        severity: 'error',
        summary: `Vault read failed for "${credential.name}"`,
        detail: credential.lastError,
        provider: credential.provider,
        credentialId: credential.id,
      });
      store.commit();
      res.status(500).json({ error: credential.lastError });
      return;
    }

    const result = await verifyAndDiscoverProvider({
      provider: credential.provider,
      apiKey,
      baseUrl: credential.baseUrl,
      allowLoopback: state.settings.security.allowCustomLoopbackEndpoints,
    });
    const now = new Date().toISOString();
    credential.lastVerifiedAt = now;
    credential.updatedAt = now;
    credential.requestCount += 1;

    let modelsAdded = 0;
    if (result.ok) {
      credential.status = credential.enabled ? 'connected' : 'disabled';
      credential.lastSuccessAt = now;
      credential.lastError = null;
      modelsAdded = mergeDiscoveredModels(credential, result.models);
      store.recordActivity({
        type: 'credential.verified',
        summary: `Verified "${credential.name}" (${result.latencyMs}ms)`,
        detail: `${result.models.length} models returned · ${modelsAdded} new added.`,
        provider: credential.provider,
        credentialId: credential.id,
      });
    } else {
      credential.status = result.rateLimited ? 'rate-limited' : 'error';
      credential.lastError = result.error;
      if (result.rateLimited) credential.rateLimitHits += 1;
      else credential.failedRequests += 1;
      store.recordActivity({
        type: result.rateLimited ? 'provider.rate-limit' : 'provider.error',
        severity: result.rateLimited ? 'warning' : 'error',
        summary: `Verification failed for "${credential.name}"`,
        detail: result.error,
        provider: credential.provider,
        credentialId: credential.id,
      });
    }
    store.commit();
    res.json({
      ok: result.ok,
      error: result.error,
      latencyMs: result.latencyMs,
      modelsReturned: result.models.length,
      modelsAdded,
      snapshot: store.getSnapshot(),
    });
  });

  app.delete('/api/credentials/:id', (req, res) => {
    const state = store.getState();
    const id = getParamId(req);
    const idx = state.credentials.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Credential not found.' });
      return;
    }
    const [removed] = state.credentials.splice(idx, 1);
    deleteSecret(id);
    // Detach associated models from deleted credential (keep usage history intact for accounting)
    state.models = state.models.filter((m) => m.credentialId !== id);
    for (const agent of state.agents) {
      if (agent.assignedCredentialId === id) {
        agent.assignedCredentialId = null;
        agent.assignedModelId = null;
        agent.updatedAt = new Date().toISOString();
      }
    }
    store.recordActivity({
      type: 'credential.deleted',
      summary: `Deleted credential "${removed.name}"`,
      detail: 'Secret removed from local vault.',
      provider: removed.provider,
      credentialId: removed.id,
    });
    store.commit();
    res.json({ snapshot: store.getSnapshot() });
  });

  // Models
  app.post('/api/models', (req, res) => {
    const parsed = createModelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid model payload.' });
      return;
    }
    const state = store.getState();
    const cred = state.credentials.find((c) => c.id === parsed.data.credentialId);
    if (!cred) {
      res.status(400).json({ error: 'Selected credential does not exist.' });
      return;
    }
    const now = new Date().toISOString();
    const record: ModelRecord = {
      id: `mdl_${crypto.randomUUID().slice(0, 12)}`,
      modelId: parsed.data.modelId,
      displayName: parsed.data.displayName || parsed.data.modelId,
      provider: parsed.data.provider,
      credentialId: parsed.data.credentialId,
      enabled: parsed.data.enabled,
      isCustom: true,
      available: cred.status === 'connected',
      capabilities: parsed.data.capabilities,
      capabilitiesSource: parsed.data.capabilities.length > 0 ? 'user-configured' : 'unknown',
      contextWindow: parsed.data.contextWindow,
      preferredRoles: parsed.data.preferredRoles,
      assignedRole: null,
      roleAssignmentSource: 'automatic',
      priority: parsed.data.priority,
      fallbackModelId: parsed.data.fallbackModelId,
      healthStatus: 'unknown',
      lastCheckedAt: null,
      lastError: null,
      createdAt: now,
      updatedAt: now,
    };
    normalizeModelRoleAssignments([...state.models, record]);
    state.models.push(record);
    store.recordActivity({
      type: 'model.updated',
      summary: `Added custom model "${record.displayName}"`,
      provider: record.provider,
      modelId: record.modelId,
      credentialId: record.credentialId,
    });
    store.commit();
    res.status(201).json({ model: record, snapshot: store.getSnapshot() });
  });

  app.patch('/api/models/:id', (req, res) => {
    const parsed = updateModelSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid model update.' });
      return;
    }
    const state = store.getState();
    const model = state.models.find((m) => m.id === getParamId(req));
    if (!model) {
      res.status(404).json({ error: 'Model not found.' });
      return;
    }
    const nextCapabilities = parsed.data.capabilities ?? model.capabilities;
    const requestedRole = parsed.data.assignedRole;
    if (requestedRole && !isModelEligibleForAssignedRole({ modelId: model.modelId, capabilities: nextCapabilities }, requestedRole)) {
      res.status(400).json({ error: 'This model is not compatible with agent roles. Keep it unassigned or choose an enabled chat model for the role.' });
      return;
    }
    if (parsed.data.displayName !== undefined) model.displayName = parsed.data.displayName;
    if (parsed.data.capabilities !== undefined) {
      model.capabilities = parsed.data.capabilities;
      model.capabilitiesSource = parsed.data.capabilities.length > 0 ? 'user-configured' : 'unknown';
    }
    if (parsed.data.assignedRole !== undefined) model.roleAssignmentSource = 'manual';
    if (parsed.data.assignedRole !== undefined && parsed.data.assignedRole !== model.assignedRole) {
      const nextRole = parsed.data.assignedRole;
      if (nextRole && nextRole !== 'helper') {
        const owner = state.models.find((candidate) => candidate.id !== model.id && candidate.assignedRole === nextRole);
        if (owner) { owner.assignedRole = model.assignedRole ?? 'helper'; owner.updatedAt = new Date().toISOString(); }
      }
      model.assignedRole = nextRole;
    }
    if (parsed.data.enabled !== undefined) model.enabled = parsed.data.enabled;
    if (parsed.data.preferredRoles !== undefined) model.preferredRoles = parsed.data.preferredRoles;
    if (!isModelEligibleForRole(model, 'developer')) {
      // A model that becomes a specialist endpoint is removed from the agent pool.
      model.assignedRole = null;
      model.preferredRoles = [];
      model.roleAssignmentSource = 'automatic';
      detachIneligibleAgents(state.agents, [model]);
    }
    normalizeModelRoleAssignments(state.models);
    if (parsed.data.priority !== undefined) model.priority = parsed.data.priority;
    if (parsed.data.fallbackModelId !== undefined) model.fallbackModelId = parsed.data.fallbackModelId;
    if (parsed.data.contextWindow !== undefined) model.contextWindow = parsed.data.contextWindow;
    model.updatedAt = new Date().toISOString();
    store.recordActivity({
      type: 'model.updated',
      summary: `Updated model "${model.displayName}"`,
      provider: model.provider,
      modelId: model.modelId,
      credentialId: model.credentialId,
    });
    store.commit();
    res.json({ model, snapshot: store.getSnapshot() });
  });

  app.delete('/api/models/:id', (req, res) => {
    const state = store.getState();
    const id = getParamId(req);
    const idx = state.models.findIndex((m) => m.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Model not found.' });
      return;
    }
    const [removed] = state.models.splice(idx, 1);
    for (const agent of state.agents) {
      if (agent.assignedModelId === id) {
        agent.assignedModelId = null;
        agent.assignedCredentialId = null;
      }
    }
    store.recordActivity({
      type: 'model.updated',
      summary: `Removed model "${removed.displayName}"`,
      provider: removed.provider,
      modelId: removed.modelId,
    });
    store.commit();
    res.json({ snapshot: store.getSnapshot() });
  });

  // Agents / Workforce
  app.post('/api/agents', (req, res) => {
    const parsed = createAgentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid agent payload.' });
      return;
    }
    const state = store.getState();
    const liveCount = state.agents.filter((a) => a.status !== 'offline' && a.status !== 'retiring').length;
    if (liveCount >= state.settings.runtime.maxConcurrentAgents) {
      res.status(409).json({
        error: `Concurrent agent limit reached (${state.settings.runtime.maxConcurrentAgents}). Raise the limit in Settings or retire an agent.`,
      });
      return;
    }
    let model: ModelRecord | undefined;
    if (parsed.data.assignedModelId) {
      model = state.models.find((m) => m.id === parsed.data.assignedModelId);
      if (!model) {
        res.status(400).json({ error: 'Assigned model does not exist.' });
        return;
      }
      if (!isModelEligibleForRole(model, parsed.data.role)) {
        res.status(400).json({ error: ineligibleModelMessage(model, parsed.data.role) });
        return;
      }
      const perModelCount = state.agents.filter(
        (a) => a.assignedModelId === model!.id && a.status !== 'offline' && a.status !== 'retiring',
      ).length;
      if (perModelCount >= state.settings.runtime.maxInstancesPerModel) {
        res.status(409).json({
          error: `Per-model instance limit reached for ${model.displayName} (${state.settings.runtime.maxInstancesPerModel}).`,
        });
        return;
      }
    }
    const now = new Date().toISOString();
    const agent: AgentInstance = {
      id: `agt_${crypto.randomUUID().slice(0, 8)}`,
      name: parsed.data.name,
      role: parsed.data.role,
      assignedModelId: model?.id ?? null,
      assignedCredentialId: model?.credentialId ?? null,
      currentTaskId: null,
      status: parsed.data.status,
      paused: false,
      contextNamespace: `ctx_${crypto.randomUUID().slice(0, 10)}`,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      startedAt: now,
      executionDurationMs: 0,
      lastActivityAt: now,
      lastAction: parsed.data.initialAction,
      taskHistory: [],
      createdAt: now,
      updatedAt: now,
    };
    state.agents.push(agent);
    store.recordActivity({
      type: 'agent.created',
      summary: `Spawned agent "${agent.name}" (${agent.role})`,
      detail: model ? `Assigned model ${model.displayName} · Context ${agent.contextNamespace}` : `No model assigned · Context ${agent.contextNamespace}`,
      agentId: agent.id,
      provider: model?.provider ?? null,
      modelId: model?.modelId ?? null,
      credentialId: model?.credentialId ?? null,
    });
    store.recordAgentLog({
      agentId: agent.id,
      kind: 'system',
      summary: `Spawned as ${agent.role} (${agent.status})`,
      content: parsed.data.initialAction,
      metadata: model ? { model: model.modelId, provider: model.provider } : null,
    });
    store.commit();
    res.status(201).json({ agent, snapshot: store.getSnapshot() });
  });

  app.patch('/api/agents/:id', (req, res) => {
    const parsed = updateAgentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid agent update.' });
      return;
    }
    const state = store.getState();
    const agent = state.agents.find((a) => a.id === getParamId(req));
    if (!agent) {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }
    // Validate before changing anything, so a rejected update leaves the agent untouched.
    if (parsed.data.role !== undefined || parsed.data.assignedModelId !== undefined) {
      const nextRole = parsed.data.role ?? agent.role;
      const nextModelId = parsed.data.assignedModelId !== undefined ? parsed.data.assignedModelId : agent.assignedModelId;
      const nextModel = state.models.find((m) => m.id === nextModelId);
      if (nextModel && !isModelEligibleForRole(nextModel, nextRole)) {
        res.status(400).json({ error: ineligibleModelMessage(nextModel, nextRole) });
        return;
      }
    }
    const now = new Date().toISOString();
    if (parsed.data.name !== undefined) agent.name = parsed.data.name;
    if (parsed.data.role !== undefined) agent.role = parsed.data.role;
    if (parsed.data.assignedModelId !== undefined) {
      if (parsed.data.assignedModelId === null) {
        agent.assignedModelId = null;
        agent.assignedCredentialId = null;
      } else {
        const model = state.models.find((m) => m.id === parsed.data.assignedModelId);
        if (!model) {
          res.status(400).json({ error: 'Assigned model does not exist.' });
          return;
        }
        agent.assignedModelId = model.id;
        agent.assignedCredentialId = model.credentialId;
        store.recordActivity({
          type: 'model.assigned',
          summary: `Assigned ${model.displayName} to "${agent.name}"`,
          agentId: agent.id,
          provider: model.provider,
          modelId: model.modelId,
          credentialId: model.credentialId,
        });
      }
    }
    if (parsed.data.paused !== undefined) agent.paused = parsed.data.paused;
    if (parsed.data.status !== undefined) {
      agent.status = parsed.data.status;
      if (parsed.data.status === 'retiring' || parsed.data.status === 'offline') {
        agent.executionDurationMs = Math.max(0, Date.now() - new Date(agent.startedAt).getTime());
      }
    }
    if (parsed.data.lastAction !== undefined) agent.lastAction = parsed.data.lastAction;
    agent.lastActivityAt = now;
    agent.updatedAt = now;

    store.recordActivity({
      type: parsed.data.status === 'retiring' || parsed.data.status === 'offline' ? 'agent.retired' : 'agent.updated',
      summary:
        parsed.data.status === 'retiring' || parsed.data.status === 'offline'
          ? `Retired agent "${agent.name}"`
          : `Updated agent "${agent.name}"`,
      detail: `Role: ${agent.role} · Status: ${agent.status}${agent.paused ? ' (paused)' : ''}`,
      agentId: agent.id,
    });
    const updateNotes: string[] = [];
    if (parsed.data.role !== undefined) updateNotes.push(`role=${parsed.data.role}`);
    if (parsed.data.status !== undefined) updateNotes.push(`status=${parsed.data.status}`);
    if (parsed.data.paused !== undefined) updateNotes.push(parsed.data.paused ? 'paused' : 'resumed');
    if (parsed.data.assignedModelId !== undefined) {
      updateNotes.push(parsed.data.assignedModelId ? `model=${parsed.data.assignedModelId}` : 'model=unassigned');
    }
    if (parsed.data.lastAction !== undefined) {
      store.recordAgentLog({
        agentId: agent.id,
        taskId: agent.currentTaskId,
        kind: 'action',
        summary: parsed.data.lastAction,
        content: updateNotes.length > 0 ? updateNotes.join(', ') : null,
      });
    } else if (updateNotes.length > 0) {
      store.recordAgentLog({
        agentId: agent.id,
        taskId: agent.currentTaskId,
        kind: 'system',
        summary: `Agent updated: ${updateNotes.join(', ')}`,
      });
    }
    store.commit();
    res.json({ agent, snapshot: store.getSnapshot() });
  });

  app.delete('/api/agents/:id', (req, res) => {
    const state = store.getState();
    const id = getParamId(req);
    const idx = state.agents.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }
    const [removed] = state.agents.splice(idx, 1);
    for (const task of state.tasks) {
      if (task.assignedAgentId === id) {
        task.assignedAgentId = null;
      }
    }
    store.recordActivity({
      type: 'agent.retired',
      summary: `Removed agent "${removed.name}"`,
      agentId: removed.id,
    });
    store.recordAgentLog({
      agentId: removed.id,
      kind: 'system',
      summary: `Agent "${removed.name}" removed from workforce`,
    });
    store.commit();
    res.json({ snapshot: store.getSnapshot() });
  });

  // Agent Logs (timestamped record of everything each agent did and said)
  app.get('/api/agents/:id/logs', (req, res) => {
    const state = store.getState();
    const id = getParamId(req);
    const kindRaw = typeof req.query.kind === 'string' ? req.query.kind : '';
    const validKind = ALL_AGENT_LOG_KINDS.some((k) => k.id === kindRaw)
      ? (kindRaw as AgentLogKind)
      : '';
    const taskId = typeof req.query.taskId === 'string' && req.query.taskId.trim() ? req.query.taskId.trim() : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const order = req.query.order === 'asc' ? 'asc' : 'desc';
    const limitNum = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const logs = filterAgentLogs(state.agentLogs, {
      agentId: id,
      taskId,
      kind: validKind,
      search,
      order,
      limit: limitNum && Number.isFinite(limitNum) && limitNum > 0 ? Math.min(2000, Math.floor(limitNum)) : undefined,
    });
    res.json({ logs });
  });

  app.get('/api/agent-logs', (req, res) => {
    const state = store.getState();
    const agentId = typeof req.query.agentId === 'string' && req.query.agentId.trim() ? req.query.agentId.trim() : undefined;
    const kindRaw = typeof req.query.kind === 'string' ? req.query.kind : '';
    const validKind = ALL_AGENT_LOG_KINDS.some((k) => k.id === kindRaw)
      ? (kindRaw as AgentLogKind)
      : '';
    const taskId = typeof req.query.taskId === 'string' && req.query.taskId.trim() ? req.query.taskId.trim() : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const order = req.query.order === 'asc' ? 'asc' : 'desc';
    const limitNum = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
    const logs = filterAgentLogs(state.agentLogs, {
      agentId,
      taskId,
      kind: validKind,
      search,
      order,
      limit: limitNum && Number.isFinite(limitNum) && limitNum > 0 ? Math.min(2000, Math.floor(limitNum)) : undefined,
    });
    res.json({ logs });
  });

  app.post('/api/agents/:id/logs', (req, res) => {
    const parsed = createAgentLogSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid agent log entry.' });
      return;
    }
    const state = store.getState();
    const agent = state.agents.find((a) => a.id === getParamId(req));
    if (!agent) {
      res.status(404).json({ error: 'Agent not found.' });
      return;
    }
    const entry = store.recordAgentLog({
      agentId: agent.id,
      taskId: parsed.data.taskId ?? agent.currentTaskId,
      kind: parsed.data.kind,
      summary: parsed.data.summary,
      content: parsed.data.content,
      metadata: parsed.data.metadata,
    });
    agent.lastActivityAt = entry.timestamp;
    if (parsed.data.kind === 'action' || parsed.data.kind === 'message') {
      agent.lastAction = parsed.data.summary;
    }
    agent.updatedAt = entry.timestamp;
    store.recordActivity({
      type: 'agent.logged',
      severity: parsed.data.kind === 'error' ? 'error' : 'info',
      summary: `${agent.name}: ${parsed.data.summary}`,
      agentId: agent.id,
      taskId: entry.taskId,
    });
    store.commit();
    res.status(201).json({ entry, snapshot: store.getSnapshot() });
  });

  app.delete('/api/agents/:id/logs', (req, res) => {
    const state = store.getState();
    const id = getParamId(req);
    state.agentLogs = state.agentLogs.filter((entry) => entry.agentId !== id);
    store.commit();
    res.json({ snapshot: store.getSnapshot() });
  });

  app.post('/api/agent-logs/clear', (_req, res) => {
    const state = store.getState();
    state.agentLogs = [];
    store.commit();
    res.json({ snapshot: store.getSnapshot() });
  });

  app.get('/api/objectives/:id/messages', (req, res) => {
    const objectiveId = getParamId(req);
    const messages = store.getState().agentMessages
      .filter((message) => message.objectiveId === objectiveId)
      .slice(0, 500);
    res.json({ messages });
  });

  app.get('/api/tasks/:id/messages', (req, res) => {
    const taskId = getParamId(req);
    const messages = store.getState().agentMessages
      .filter((message) => message.taskId === taskId)
      .slice(0, 200);
    res.json({ messages });
  });

  // Objectives & Tasks
  app.post('/api/objectives', async (req, res) => {
    const parsed = createObjectiveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid objective payload.' });
      return;
    }
    const state = store.getState();
    const coordinatorAgent = parsed.data.coordinatorAgentId
      ? state.agents.find((agent) => agent.id === parsed.data.coordinatorAgentId && agent.role === 'coordinator')
      : null;
    if (parsed.data.coordinatorAgentId && !coordinatorAgent) {
      res.status(400).json({ error: 'The selected coordinator agent does not exist or does not have the coordinator role.' });
      return;
    }
    if (coordinatorAgent && (coordinatorAgent.status !== 'idle' || coordinatorAgent.paused)) {
      res.status(409).json({ error: 'The selected coordinator is not available. Choose an idle, unpaused coordinator.' });
      return;
    }
    const now = new Date().toISOString();
    let folder = projectRoot();
    if (parsed.data.projectRoot) {
      if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Choosing a task folder is restricted to local requests.' }); return; }
      try { folder = checkFolder(parsed.data.projectRoot); } catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
    }

    const objectiveId = `obj_${crypto.randomUUID().slice(0, 10)}`;

    let decompositionMode: ObjectiveRecord['decompositionMode'] = 'manual';
    let decomposedByModelId: string | null = null;
    const createdTasks: TaskRecord[] = [];
    let decompositionError: string | null = null;
    let plannedItems: ObjectivePlanItem[] = [];

    if (parsed.data.decomposeWithModelId || parsed.data.manualTasks.length === 0) {
      const decomposition = await decomposeObjectiveWithFallback(parsed.data.title, parsed.data.description, parsed.data.decomposeWithModelId);
      plannedItems = decomposition.items;
      if (plannedItems.length > 0) {
        decompositionMode = 'provider-decomposed';
        decomposedByModelId = decomposition.modelId;
        const ids = plannedItems.map(() => 'tsk_' + crypto.randomUUID().slice(0, 10));
        plannedItems.forEach((item, index) => {
          createdTasks.push({
            id: ids[index], objectiveId, title: item.title, description: item.description, status: 'queued',
            assignedAgentId: null,
            dependsOnTaskIds: item.dependsOnIndexes.map((dependency) => ids[dependency]),
            requiredRole: item.requiredRole, inputTokens: 0, outputTokens: 0, lastError: null,
            createdAt: now, updatedAt: now, completedAt: null, result: null, attemptCount: 0,
            maxAttempts: getRetryBudget(state.settings.runtime.retryMaxAttempts),
          });
        });
      } else {
        decompositionError = decomposition.error;
      }
    }

    if (createdTasks.length === 0 && parsed.data.manualTasks.length > 0) {
      for (const item of parsed.data.manualTasks) {
        createdTasks.push({
          id: 'tsk_' + crypto.randomUUID().slice(0, 10), objectiveId, title: item.title, description: item.description,
          status: 'queued', assignedAgentId: null, dependsOnTaskIds: [], requiredRole: item.requiredRole,
          inputTokens: 0, outputTokens: 0, lastError: null, createdAt: now, updatedAt: now, completedAt: null,
          result: null, attemptCount: 0, maxAttempts: Math.max(1, state.settings.runtime.retryMaxAttempts + 1),
        });
      }
      plannedItems = parsed.data.manualTasks.map((item) => ({ ...item, requiredRole: item.requiredRole, dependsOnIndexes: [] }));
    }

    const coordinatorPlan = plannedItems.slice(0, 12).map((item, index) => ({
      index,
      title: item.title,
      description: item.description.slice(0, 500),
      requiredRole: item.requiredRole,
      dependsOnIndexes: item.dependsOnIndexes.filter((dependency) => dependency < 12),
    }));
    const planDescription = coordinatorPlan.length > 0
      ? JSON.stringify(coordinatorPlan) + (plannedItems.length > coordinatorPlan.length ? '\nAdditional plan items were omitted from this compact brief; derive any missing work from the objective and acceptance criteria.' : '')
      : 'No valid initial plan was produced. Create a complete plan from the objective brief, then delegate it to specialist agents.';
    const coordinatorTask: TaskRecord = {
      id: 'tsk_' + crypto.randomUUID().slice(0, 10),
      objectiveId,
      title: ('Coordinate objective: ' + parsed.data.title).slice(0, 160),
      description: [
        'You are responsible for coordinating this objective from start to finish.',
        'Objective brief: ' + parsed.data.description,
        'Proposed work plan (JSON): ' + planDescription,
        'Delegate each planned work item using delegate_task. Create tasks in dependency order and use the task IDs returned by delegation to set downstream dependencies. Delegate independent research, review and test work to Helpers by setting useHelperPool=true when appropriate. Share relevant context with send_message. Once every required work item has been delegated, call finalize_objective exactly once.',
      ].join('\n\n'),
      status: 'queued', assignedAgentId: coordinatorAgent?.id ?? null, dependsOnTaskIds: [], requiredRole: 'coordinator',
      inputTokens: 0, outputTokens: 0, lastError: null, createdAt: now, updatedAt: now, completedAt: null,
      result: null, attemptCount: 0, maxAttempts: Math.max(1, state.settings.runtime.retryMaxAttempts + 1),
    };
    createdTasks.splice(0, createdTasks.length, coordinatorTask);
    const objective: ObjectiveRecord = {
      id: objectiveId,
      projectRoot: folder,
      title: parsed.data.title,
      description: parsed.data.description,
      decompositionMode,
      decomposedByModelId,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    state.objectives.unshift(objective);
    state.tasks.unshift(...createdTasks);

    store.recordActivity({
      type: 'objective.created',
      summary: `Created objective "${objective.title}"`,
      detail: `Coordinator task created; ${plannedItems.length} proposed work item(s) available (${decompositionMode}).${decompositionError ? ' Decomposition fallback: ' + decompositionError : ''}`,
    });
    store.commit();
    res.status(201).json({
      objective,
      tasks: createdTasks,
      decompositionError,
      snapshot: store.getSnapshot(),
    });
  });

  app.post('/api/tasks', (req, res) => {
    const parsed = createTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task payload.' });
      return;
    }
    let folder = projectRoot();
    if (parsed.data.projectRoot) {
      if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Choosing a task folder is restricted to local requests.' }); return; }
      try { folder = checkFolder(parsed.data.projectRoot); } catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
    }
    const state = store.getState();
    const assignedAgent = parsed.data.assignedAgentId
      ? state.agents.find((agent) => agent.id === parsed.data.assignedAgentId)
      : null;
    if (parsed.data.assignedAgentId && !assignedAgent) {
      res.status(404).json({ error: 'The selected agent does not exist.' });
      return;
    }
    if (assignedAgent && parsed.data.requiredRole && assignedAgent.role !== parsed.data.requiredRole) {
      res.status(400).json({ error: 'Task role "' + parsed.data.requiredRole + '" does not match the assigned agent role "' + assignedAgent.role + '".' });
      return;
    }
    const existingAssignedTask = assignedAgent
      ? state.tasks.find((task) =>
          task.assignedAgentId === assignedAgent.id &&
          (task.status === 'queued' || task.status === 'in-progress'),
        )
      : undefined;
    if (assignedAgent && (assignedAgent.status !== 'idle' || assignedAgent.paused || existingAssignedTask)) {
      res.status(409).json({
        error: existingAssignedTask
          ? 'The selected agent already has a queued or running task. Wait for it to finish before assigning another task.'
          : 'The selected agent is not available. Choose an idle, unpaused agent.',
      });
      return;
    }
    const dependencyValidation = validateTaskDependencies(state.tasks, parsed.data.objectiveId, null, parsed.data.dependsOnTaskIds);
    if (!dependencyValidation.valid) {
      res.status(400).json({ error: dependencyValidation.error });
      return;
    }
    const now = new Date().toISOString();
    const task: TaskRecord = {
      id: `tsk_${crypto.randomUUID().slice(0, 10)}`,
      projectRoot: folder,
      objectiveId: parsed.data.objectiveId,
      title: parsed.data.title,
      description: parsed.data.description,
      status: parsed.data.status,
      assignedAgentId: parsed.data.assignedAgentId,
      dependsOnTaskIds: parsed.data.dependsOnTaskIds,
      requiredRole: assignedAgent?.role ?? parsed.data.requiredRole,
      inputTokens: 0,
      outputTokens: 0,
      lastError: null,
      createdAt: now,
      updatedAt: now,
      completedAt: parsed.data.status === 'completed' ? now : null,
    };
    state.tasks.unshift(task);
    if (task.assignedAgentId && assignedAgent) {
      const agent = assignedAgent;
      agent.currentTaskId = task.id;
      agent.lastAction = `Assigned task: ${task.title}`;
      agent.lastActivityAt = now;
      agent.taskHistory.unshift({
        taskId: task.id,
        title: task.title,
        status: task.status,
        startedAt: now,
        endedAt: null,
        tokensUsed: 0,
      });
      store.recordAgentLog({
        agentId: agent.id,
        taskId: task.id,
        kind: 'system',
        summary: `Assigned task: ${task.title}`,
        content: task.description || null,
      });
    }
    store.recordActivity({
      type: 'task.created',
      summary: `Queued task "${task.title}"`,
      taskId: task.id,
      agentId: task.assignedAgentId,
    });
    store.commit();
    res.status(201).json({ task, snapshot: store.getSnapshot() });
  });

  app.patch('/api/tasks/:id', (req, res) => {
    const parsed = updateTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task update.' });
      return;
    }
    const state = store.getState();
    const task = state.tasks.find((t) => t.id === getParamId(req));
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (parsed.data.dependsOnTaskIds !== undefined) {
      const dependencyValidation = validateTaskDependencies(state.tasks, task.objectiveId, task.id, parsed.data.dependsOnTaskIds);
      if (!dependencyValidation.valid) {
        res.status(400).json({ error: dependencyValidation.error });
        return;
      }
    }
    const now = new Date().toISOString();
    const prevStatus: TaskStatus = task.status;
    if (parsed.data.title !== undefined) task.title = parsed.data.title;
    if (parsed.data.description !== undefined) task.description = parsed.data.description;
    if (parsed.data.status !== undefined) {
      task.status = parsed.data.status;
      if (parsed.data.status === 'completed') task.completedAt = now;
      else if (task.completedAt) task.completedAt = null;
    }
    if (parsed.data.assignedAgentId !== undefined) task.assignedAgentId = parsed.data.assignedAgentId;
    if (parsed.data.dependsOnTaskIds !== undefined) task.dependsOnTaskIds = parsed.data.dependsOnTaskIds;
    if (parsed.data.requiredRole !== undefined) task.requiredRole = parsed.data.requiredRole;
    if (parsed.data.lastError !== undefined) task.lastError = parsed.data.lastError;
    task.updatedAt = now;

    if (task.assignedAgentId) {
      const agent = state.agents.find((a) => a.id === task.assignedAgentId);
      if (agent) {
        const hist = agent.taskHistory.find((h) => h.taskId === task.id);
        if (hist) {
          hist.status = task.status;
          if (task.status === 'completed' || task.status === 'failed') hist.endedAt = now;
        } else {
          agent.taskHistory.unshift({
            taskId: task.id,
            title: task.title,
            status: task.status,
            startedAt: now,
            endedAt: task.status === 'completed' || task.status === 'failed' ? now : null,
            tokensUsed: task.inputTokens + task.outputTokens,
          });
        }
        agent.lastActivityAt = now;
        agent.currentTaskId = task.status === 'completed' || task.status === 'failed' ? null : task.id;
        store.recordAgentLog({
          agentId: agent.id,
          taskId: task.id,
          kind: task.status === 'failed' ? 'error' : 'system',
          summary: `Task "${task.title}" → ${task.status}`,
          content: task.lastError ?? null,
        });
      }
    }

    if (task.objectiveId) {
      const objective = state.objectives.find((o) => o.id === task.objectiveId);
      if (objective) {
        const scoped = state.tasks.filter((t) => t.objectiveId === objective.id && !isSuperseded(t, state.tasks));
        objective.status = getObjectiveStatus(scoped);
        objective.updatedAt = now;
      }
    }

    store.recordActivity({
      type:
        task.status === 'completed' && prevStatus !== 'completed'
          ? 'task.completed'
          : task.status === 'failed' && prevStatus !== 'failed'
            ? 'task.failed'
            : 'task.updated',
      severity: task.status === 'failed' ? 'error' : 'info',
      summary: `Task "${task.title}" → ${task.status}`,
      detail: task.lastError ?? null,
      taskId: task.id,
      agentId: task.assignedAgentId,
    });
    store.commit();
    res.json({ task, snapshot: store.getSnapshot() });
  });

  app.delete('/api/tasks/:id', (req, res) => {
    const state = store.getState();
    const id = getParamId(req);
    const idx = state.tasks.findIndex((t) => t.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const [removed] = state.tasks.splice(idx, 1);
    store.recordActivity({
      type: 'task.updated',
      summary: `Deleted task "${removed.title}"`,
      taskId: removed.id,
    });
    store.commit();
    res.json({ snapshot: store.getSnapshot() });
  });

  // Pricing (versioned, never invented)
  app.post('/api/pricing', (req, res) => {
    const parsed = upsertPricingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid pricing payload.' });
      return;
    }
    const state = store.getState();
    const existing = state.pricing.filter(
      (p) => p.provider === parsed.data.provider && p.modelId === parsed.data.modelId,
    );
    const nextVersion = existing.reduce((max, p) => Math.max(max, p.version), 0) + 1;
    const now = new Date().toISOString();
    const record: PricingVersion = {
      id: `prc_${crypto.randomUUID().slice(0, 10)}`,
      provider: parsed.data.provider,
      modelId: parsed.data.modelId,
      version: nextVersion,
      inputPerMillionUsd: parsed.data.inputPerMillionUsd,
      outputPerMillionUsd: parsed.data.outputPerMillionUsd,
      cachedInputPerMillionUsd: parsed.data.cachedInputPerMillionUsd,
      currency: 'USD',
      sourceNote: parsed.data.sourceNote,
      effectiveFrom: now,
      updatedAt: now,
    };
    state.pricing.unshift(record);
    store.recordActivity({
      type: 'pricing.updated',
      summary: `Saved pricing v${nextVersion} for ${record.modelId}`,
      detail: `$${record.inputPerMillionUsd}/M in · $${record.outputPerMillionUsd}/M out (${record.sourceNote})`,
      provider: record.provider,
      modelId: record.modelId,
    });
    store.commit();
    res.status(201).json({ pricing: record, snapshot: store.getSnapshot() });
  });

  const isLocalProjectRequest = (req: Request): boolean => {
    const address = req.socket.remoteAddress ?? '';
    return address === '127.0.0.1' || address === '::1' || address.startsWith('::ffff:127.');
  };

  // Agent Skills
  app.get('/api/skills', async (_req, res) => {
    try {
      res.json({ skills: await listAgentSkills() });
    } catch (error) {
      res.status(403).json({ error: error instanceof Error ? error.message : 'Could not list Agent Skills.' });
    }
  });

  app.get('/api/skills/:name', async (req, res) => {
    try {
      res.json(await readAgentSkill(req.params.name));
    } catch (error) {
      res.status(404).json({ error: error instanceof Error ? error.message : 'Could not read Agent Skill.' });
    }
  });

  app.get('/api/skills/:name/resources', async (req, res) => {
    const resourcePath = typeof req.query.path === 'string' ? req.query.path : '';
    if (!resourcePath) {
      res.status(400).json({ error: 'A relative skill resource path is required.' });
      return;
    }
    try {
      res.json(await readAgentSkillResource(req.params.name, resourcePath));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Could not read skill resource.' });
    }
  });

  app.post('/api/skills/install', async (req, res) => {
    const parsed = z.object({
      url: z.string().trim().url().max(2048),
      path: z.string().trim().max(500).optional().default(''),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid skill repository request.' });
      return;
    }
    try {
      res.status(201).json(await installSkillFromGitHub(parsed.data.url, parsed.data.path));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Skill installation failed.' });
    }
  });

  app.post('/api/skills/:name/dependencies', async (req, res) => {
    try {
      res.json(await installAgentSkillDependencies(req.params.name));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Skill dependency installation failed.' });
    }
  });

  app.post('/api/skills/:name/scripts', async (req, res) => {
    const parsed = z.object({
      path: z.string().trim().min(1).max(500),
      args: z.array(z.string().max(1000)).max(30).optional().default([]),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid skill script request.' });
      return;
    }
    try {
      res.json(await runAgentSkillScript(req.params.name, parsed.data.path, parsed.data.args));
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Skill script execution failed.' });
    }
  });

  // Local Agentic Terminal directives are queued for the selected agent's next model-turn boundary.
  app.post('/api/terminal/comms', (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ queued: false, message: 'Terminal communications are restricted to local requests.' }); return; }
    const parsed = z.object({
      agentId: z.string().trim().min(1).max(160),
      message: z.string().trim().min(1).max(12000),
    }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ queued: false, message: parsed.error.issues[0]?.message || 'Invalid directive.' }); return; }
    const result = agentRuntime.queueTerminalInstruction(parsed.data.agentId, parsed.data.message);
    if (!result.queued) { res.json(result); return; }
    res.json(result);
  });

  // Persistent, agent-addressed terminal conversations. Direct messages are bound to
  // the agent's explicitly assigned model; team messages fan out to one available
  // instance per core role without changing model assignments or priorities.
  app.post('/api/terminal/do', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'File requests are restricted to local requests.' }); return; }
    const parsed = z.object({ message: z.string().trim().min(1).max(8000), last: z.string().max(500).default(''), cwd: z.string().max(500).default(''), projectRoot: z.string().max(2000).optional() }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'A message is required.' }); return; }
    let folder = projectRoot();
    try { if (parsed.data.projectRoot) folder = checkFolder(parsed.data.projectRoot); } catch (error) { res.status(400).json({ error: (error as Error).message }); return; }
    res.json(await inFolder(folder, () => runFileRequest(parsed.data.message, parsed.data.last, async (instruction, current) => {
      const state = store.getState();
      const agents = [...state.agents].sort((a, b) => Number(b.role === 'developer') - Number(a.role === 'developer'));
      let failure = 'No agent has a usable text model.';
      let tries = 0;
      for (const agent of agents) {
        const model = state.models.find((item) => item.id === agent.assignedModelId && item.enabled && item.available);
        const credential = model && state.credentials.find((item) => item.id === model.credentialId && item.enabled);
        const apiKey = credential ? getSecret(credential.id) : null;
        if (!model || !credential || !apiKey || /whisper|orpheus|guard|tts|speech/i.test(model.modelId) || tries++ >= 4) continue;
        const result = await runAgentCompletionCall({
          provider: credential.provider, apiKey, baseUrl: credential.baseUrl, modelId: model.modelId,
          messages: [
            { role: 'system', content: 'You write one file. Reply with the complete new file text only: no explanation and no code fences.' },
            { role: 'user', content: 'Instruction: ' + instruction + '\n\nCurrent file text:\n' + current },
          ],
          allowLoopback: state.settings.security.allowCustomLoopbackEndpoints,
          timeoutMs: state.settings.runtime.requestTimeoutSeconds * 1000,
        });
        if (result.ok && result.text) return { text: result.text.replace(/^```\w*\n([\s\S]*?)\n?```\s*$/, '$1'), agent: agent.name };
        failure = result.error ?? 'The model returned nothing.';
      }
      throw new Error(failure.slice(0, 200));
    }, parsed.data.cwd)));
  });

  app.post('/api/terminal/chat', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ ok: false, error: 'Terminal chat is restricted to local requests.' }); return; }
    const parsed = z.object({
      agentId: z.string().trim().min(1).max(160),
      role: z.string().trim().min(1).max(40).optional(),
      message: z.string().trim().min(1).max(12000),
    }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || 'Invalid terminal message.' }); return; }

    const state = store.getState();
    const requested = (parsed.data.role ?? parsed.data.agentId).toLowerCase();
    const explicitAgent = state.agents.find((agent) => agent.id === parsed.data.agentId);
    let targets = requested === 'team' && !explicitAgent
      ? state.agents.filter((agent) => agent.status !== 'offline' && agent.status !== 'retiring' && agent.assignedModelId)
          .filter((agent, index, all) => all.findIndex((candidate) => candidate.role === agent.role) === index)
      : explicitAgent
        ? explicitAgent.role === requested && explicitAgent.status !== 'offline' && explicitAgent.status !== 'retiring' && explicitAgent.assignedModelId
          ? [explicitAgent] : []
        : state.agents.filter((agent) => agent.role === requested && agent.status !== 'offline' && agent.status !== 'retiring' && agent.assignedModelId)
            .sort((a, b) => Number(a.status !== 'idle' || a.paused) - Number(b.status !== 'idle' || b.paused))
            .slice(0, 1);
    if (!targets.length) {
      res.status(explicitAgent ? 409 : 404).json({
        ok: false,
        error: explicitAgent
          ? 'The selected agent is not assigned to the requested ' + requested + ' role. No other role will answer on its behalf.'
          : requested === 'team' ? 'No available agents have assigned models.' : 'No matching agent was found.',
      });
      return;
    }

    const answers: Array<{ agentId: string; agentName: string; role: string; model: string; answer: string; ok: boolean; error?: string }> = [];
    await Promise.all(targets.map(async (agent) => {
      const model = state.models.find((item) => item.id === agent.assignedModelId && item.enabled && item.available && isModelEligibleForRole(item, agent.role));
      const credential = model ? state.credentials.find((item) => item.id === model.credentialId && item.enabled) : undefined;
      const apiKey = credential ? getSecret(credential.id) : null;
      if (!model || !credential || !apiKey) {
        answers.push({ agentId: agent.id, agentName: agent.name, role: agent.role, model: model?.displayName ?? 'unassigned', answer: '', ok: false, error: 'This agent does not have a usable explicitly assigned model and credential.' });
        return;
      }

      const task = agent.currentTaskId ? state.tasks.find((item) => item.id === agent.currentTaskId) : undefined;
      const terminalThreadId = 'terminal:' + agent.id;
      let migratedHistory = false;
      for (const item of state.agentMessages) {
        const isTerminalMessage = (item.fromAgentId === 'terminal:user' && item.toAgentId === agent.id)
          || (item.fromAgentId === agent.id && item.toAgentId === 'terminal:user');
        if (isTerminalMessage && item.objectiveId !== terminalThreadId) {
          item.objectiveId = terminalThreadId;
          item.taskId = null;
          migratedHistory = true;
        }
      }
      if (migratedHistory) store.commit();
      const history = state.agentMessages
        .filter((item) => item.objectiveId === terminalThreadId && (
          (item.fromAgentId === 'terminal:user' && item.toAgentId === agent.id) ||
          (item.fromAgentId === agent.id && item.toAgentId === 'terminal:user')))
        .slice(0, 20)
        .reverse();
      store.recordAgentMessage({
        objectiveId: terminalThreadId, taskId: null,
        fromAgentId: 'terminal:user', toAgentId: agent.id, kind: 'question', content: parsed.data.message,
      });
      store.commit();
      const systemPrompt = [
        'You are ' + agent.name + ', an Agentic Systems ' + agent.role + ' agent.',
        'You are responding to a direct message in the Agentic Terminal, not executing a task.',
        'Your assigned model is ' + model.displayName + ' (' + model.modelId + '). Preserve this agent identity and role.',
        'Answer using only the supplied project/runtime context and conversation history. Be clear about uncertainty.',
        'Do not claim to have run tools, changed files, delegated work, or completed actions. This chat endpoint is read-only.',
        'If the user gives an instruction that requires changing active work, tell them to use the task directive workflow instead.',
        'Current agent state: ' + agent.status + '. Last action: ' + agent.lastAction,
        task ? 'Current task: ' + task.title + '\nTask description: ' + task.description : 'Current task: none.',
        'Other agents: ' + state.agents.map((item) => item.name + ' [' + item.role + '] ' + item.status).join('; '),
        'Recent tasks: ' + state.tasks.slice(0, 20).map((item) => item.title + ' [' + item.status + ']').join('; '),
        'Recent task results and verified file evidence: ' + state.tasks.slice(0, 12).map((item) => JSON.stringify({ title: item.title, status: item.status, result: item.result ?? null, lastError: item.lastError, createdFiles: item.evidence?.createdFiles ?? [] })).join('\n'),
        'When asked where a file was created, report only an exact path present in the verified createdFiles evidence or task result. Never infer a project root, filename location, or successful creation from a completed status alone. If no exact path is recorded, say the location is not verified.',
      ].join('\n\n');
      const result = await runAgentCompletionCall({
        provider: credential.provider, apiKey, baseUrl: credential.baseUrl, modelId: model.modelId,
        messages: [
          { role: 'system', content: systemPrompt },
          ...history.map((item) => ({ role: item.fromAgentId === 'terminal:user' ? 'user' as const : 'assistant' as const, content: item.content })),
          { role: 'user', content: parsed.data.message },
        ],
        allowLoopback: state.settings.security.allowCustomLoopbackEndpoints,
        timeoutMs: state.settings.runtime.requestTimeoutSeconds * 1000,
      });
      credential.requestCount += 1;
      const { costUsd } = calculateUsageCost({
        provider: credential.provider, modelId: model.modelId,
        inputTokens: result.inputTokens, outputTokens: result.outputTokens, cachedTokens: result.cachedTokens,
      }, state.pricing);
      if (result.ok && result.text?.trim()) {
        credential.status = 'connected'; credential.lastSuccessAt = new Date().toISOString(); credential.lastError = null;
      } else {
        credential.failedRequests += 1; credential.status = result.rateLimited ? 'rate-limited' : 'error'; credential.lastError = result.error;
      }
      store.recordUsage({
        provider: credential.provider, credentialId: credential.id, modelId: model.modelId,
        agentId: agent.id, taskId: null,
        inputTokens: result.inputTokens, outputTokens: result.outputTokens, cachedTokens: result.cachedTokens,
        totalTokens: result.inputTokens + result.outputTokens, costUsd,
        costSource: costUsd === null ? 'unpriced' : result.usageSource, usageSource: result.usageSource,
        latencyMs: result.latencyMs, status: result.ok ? 'ok' : result.rateLimited ? 'rate-limited' : 'error',
        errorMessage: result.error,
      });
      const answer = result.ok && result.text?.trim() ? result.text.slice(0, 20000) : '';
      if (answer) store.recordAgentMessage({
        objectiveId: terminalThreadId, taskId: null,
        fromAgentId: agent.id, toAgentId: 'terminal:user', kind: 'answer', content: answer,
      });
      else store.recordAgentMessage({
        objectiveId: terminalThreadId, taskId: null,
        fromAgentId: agent.id, toAgentId: 'terminal:user', kind: 'system',
        content: result.error ?? 'The assigned model returned no answer.',
      });
      store.recordAgentLog({
        agentId: agent.id, taskId: null, kind: answer ? 'message' : 'error',
        summary: answer ? 'Answered direct terminal message' : 'Direct terminal message failed',
        content: answer || result.error || 'The assigned model returned no answer.',
      });
      answers.push({
        agentId: agent.id, agentName: agent.name, role: agent.role, model: model.displayName,
        answer, ok: Boolean(answer), ...(!answer ? { error: result.error ?? 'The assigned model returned no answer.' } : {}),
      });
    }));
    store.commit();
    res.json({ ok: answers.some((item) => item.ok), answers });
  });

  app.post('/api/terminal/control', (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ ok: false, message: 'Terminal controls are restricted to local requests.' }); return; }
    const parsed = z.object({
      action: z.enum(['pause-agent', 'resume-agent', 'cancel-task', 'inject']),
      agentId: z.string().trim().min(1).max(160).optional(),
      taskId: z.string().trim().min(1).max(160).optional(),
      message: z.string().trim().min(1).max(12000).optional(),
    }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ ok: false, message: parsed.error.issues[0]?.message || 'Invalid terminal control request.' }); return; }
    const value = parsed.data;
    if (value.action === 'pause-agent' || value.action === 'resume-agent') {
      if (!value.agentId) { res.status(400).json({ ok: false, message: 'An agent ID, name or role is required.' }); return; }
      const result = agentRuntime.setAgentPaused(value.agentId, value.action === 'pause-agent');
      res.status(result.updated ? 200 : 404).json({ ok: result.updated, ...result });
      return;
    }
    if (value.action === 'cancel-task') {
      if (!value.taskId) { res.status(400).json({ ok: false, message: 'A task ID is required.' }); return; }
      const result = agentRuntime.cancelTask(value.taskId);
      res.status(result.requested ? 200 : 409).json({ ok: result.requested, ...result });
      return;
    }
    if (!value.agentId || !value.message) { res.status(400).json({ ok: false, message: 'An agent and directive message are required.' }); return; }
    const result = agentRuntime.queueTerminalInstruction(value.agentId, value.message);
    res.status(result.queued ? 200 : 409).json({ ok: result.queued, ...result });
  });

  app.get('/api/terminal/chat/:agentId', (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Terminal history is restricted to local requests.' }); return; }
    const agentId = req.params.agentId;
    if (!store.getState().agents.some((agent) => agent.id === agentId)) { res.status(404).json({ error: 'Agent not found.' }); return; }
    const messages = store.getState().agentMessages
      .filter((item) => item.objectiveId === 'terminal:' + agentId && ((item.fromAgentId === 'terminal:user' && item.toAgentId === agentId) || (item.fromAgentId === agentId && item.toAgentId === 'terminal:user')))
      .slice(0, 40).reverse()
      .map((item) => ({ role: item.fromAgentId === 'terminal:user' ? 'user' : 'agent', content: item.content, createdAt: item.createdAt }));
    res.json({ agentId, messages });
  });

  app.get('/api/terminal/artifacts', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Artifact browsing is restricted to local requests.' }); return; }
    const requested = typeof req.query.path === 'string' ? req.query.path : '.agentic/artifacts';
    const safePath = requested.replace(/\\/g, '/');
    if (!/^\.agentic\/artifacts(?:\/[A-Za-z0-9._ -]+)*$/.test(safePath) || safePath.split('/').some((part) => part === '.' || part === '..')) {
      res.status(400).json({ error: 'Artifact paths must stay inside .agentic/artifacts.' }); return;
    }
    try {
      const entries = await listProjectFiles(safePath);
      res.json({ path: safePath, entries });
    } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Could not list artifacts.' }); }
  });

  app.post('/api/terminal/artifacts/read', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Artifact previews are restricted to local requests.' }); return; }
    const parsed = z.object({ path: z.string().trim().min(1).max(500) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'A valid artifact path is required.' }); return; }
    const safePath = parsed.data.path.replace(/\\/g, '/');
    if (!/^\.agentic\/artifacts\/[A-Za-z0-9._ -]+(?:\/[A-Za-z0-9._ -]+)*$/.test(safePath) || safePath.split('/').some((part) => part === '.' || part === '..')) {
      res.status(400).json({ error: 'Only files inside .agentic/artifacts can be previewed.' }); return;
    }
    const extension = safePath.split('.').pop()?.toLowerCase() ?? '';
    const previewable = new Set(['md','markdown','txt','json','ts','tsx','js','jsx','mjs','cjs','css','html','xml','yaml','yml','toml','py','sh','ps1','mmd','mermaid','log','sql']);
    if (!previewable.has(extension)) { res.status(415).json({ error: 'Preview supports text, Markdown, source code and Mermaid source files only.' }); return; }
    try {
      const file = await readProjectFile(safePath);
      res.json({ path: file.path, content: file.content, size: file.size });
    } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Could not preview artifact.' }); }
  });

  // Single-turn assistant requests for ask, review and debug workflows
  app.post('/api/assistant/ask', async (req, res) => {
    const parsed = z.object({
      prompt: z.string().trim().min(1).max(30_000).optional(),
      messages: z.array(z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(30_000),
      })).min(1).max(40).optional(),
      systemPrompt: z.string().trim().max(8_000).optional().default('You are Agentic Systems, a precise software engineering assistant. Base conclusions on supplied context and identify uncertainty.'),
      modelId: z.string().trim().min(1).max(200).optional(),
    }).superRefine((value, context) => {
      if (!value.prompt && !value.messages?.length) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'A prompt or conversation message history is required.' });
      }
      const totalCharacters = (value.prompt?.length ?? 0) + (value.messages ?? []).reduce((total, message) => total + message.content.length, 0);
      if (totalCharacters > 80_000) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Conversation context is limited to 80,000 characters per request.' });
      }
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || 'Invalid assistant request.' });
      return;
    }
    try {
      const state = store.getState();
      const candidates = state.models
        .filter((item) => item.enabled && (!parsed.data.modelId || item.id === parsed.data.modelId || item.modelId === parsed.data.modelId))
        .filter((item) => state.credentials.some((credential) => credential.id === item.credentialId && credential.enabled))
        .sort((a, b) => a.priority - b.priority || a.displayName.localeCompare(b.displayName));
      const model = candidates[0];
      if (!model) {
        res.status(400).json({ ok: false, error: 'No enabled model with an enabled credential is available.' });
        return;
      }
      const credential = state.credentials.find((item) => item.id === model.credentialId);
      const apiKey = credential ? getSecret(credential.id) : null;
      if (!credential || !apiKey) {
        res.status(400).json({ ok: false, error: 'The selected model credential has no readable secret in the local vault.' });
        return;
      }
      const result = await runAgentCompletionCall({
        provider: model.provider,
        apiKey,
        baseUrl: credential.baseUrl,
        modelId: model.modelId,
        messages: [
          { role: 'system', content: parsed.data.systemPrompt },
          ...(parsed.data.messages ?? [{ role: 'user' as const, content: parsed.data.prompt ?? '' }]),
        ],
        allowLoopback: state.settings.security.allowCustomLoopbackEndpoints,
        timeoutMs: state.settings.runtime.requestTimeoutSeconds * 1000,
      });
      credential.requestCount += 1;
      const { costUsd } = calculateUsageCost({
        provider: credential.provider,
        modelId: model.modelId,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedTokens: result.cachedTokens,
      }, state.pricing);
      if (result.ok) {
        credential.lastSuccessAt = new Date().toISOString();
        credential.status = 'connected';
        credential.lastError = null;
      } else if (result.rateLimited) {
        credential.rateLimitHits += 1;
        credential.status = 'rate-limited';
        credential.lastError = result.error;
      } else {
        credential.failedRequests += 1;
        credential.status = 'error';
        credential.lastError = result.error;
      }
      store.recordUsage({
        provider: credential.provider,
        credentialId: credential.id,
        modelId: model.modelId,
        agentId: null,
        taskId: null,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedTokens: result.cachedTokens,
        totalTokens: result.inputTokens + result.outputTokens,
        costUsd,
        costSource: costUsd === null ? 'unpriced' : result.usageSource,
        usageSource: result.usageSource,
        latencyMs: result.latencyMs,
        status: result.ok ? 'ok' : result.rateLimited ? 'rate-limited' : 'error',
        errorMessage: result.error,
      });
      if (!result.ok) {
        store.recordActivity({
          type: result.rateLimited ? 'provider.rate-limit' : 'provider.error',
          severity: result.rateLimited ? 'warning' : 'error',
          summary: 'Assistant request failed',
          detail: result.error ?? 'Provider request failed.',
          provider: credential.provider,
          modelId: model.modelId,
          credentialId: credential.id,
        });
      }
      store.commit();
      res.json({
        ok: result.ok,
        answer: result.text,
        error: result.error,
        model: { id: model.id, provider: model.provider, modelId: model.modelId, displayName: model.displayName },
        usage: { inputTokens: result.inputTokens, outputTokens: result.outputTokens, totalTokens: result.inputTokens + result.outputTokens, costUsd, latencyMs: result.latencyMs },
      });
    } catch (error) {
      res.status(400).json({ ok: false, error: error instanceof Error ? error.message : 'Assistant request failed.' });
    }
  });

  // Web research and controlled resource downloads
  app.post('/api/web/search', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Web tools are restricted to local requests.' }); return; }
    const parsed = z.object({ query: z.string().trim().min(1).max(500), limit: z.number().int().min(1).max(20).optional().default(8) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid search request.' }); return; }
    try { res.json(await searchWeb(parsed.data.query, parsed.data.limit)); }
    catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Web search failed.' }); }
  });

  app.post('/api/web/open', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Web tools are restricted to local requests.' }); return; }
    const parsed = z.object({ url: z.string().trim().min(1).max(2048) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'A valid URL is required.' }); return; }
    try { res.json(await openWeb(parsed.data.url)); }
    catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Could not open URL.' }); }
  });

  app.post('/api/web/download', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Web downloads are restricted to local requests.' }); return; }
    const parsed = z.object({ url: z.string().trim().min(1).max(2048) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'A valid URL is required.' }); return; }
    try {
      const result = await downloadWeb(parsed.data.url);
      store.recordActivity({ type: 'config.updated', summary: 'Downloaded web resource', detail: result.path + ' (' + result.bytes + ' bytes)' });
      store.commit();
      res.json(result);
    } catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : 'Web download failed.' }); }
  });

  // Backup export contains application state only; provider secret values and vault key material are never exported.
  app.get('/api/backup/export', (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Backup export is restricted to local requests.' }); return; }
    res.json({ format: 'agentic-backup', version: 1, createdAt: new Date().toISOString(), snapshot: store.getSnapshot() });
  });

  app.post('/api/backup/restore', (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Backup restore is restricted to local requests.' }); return; }
    const parsed = z.object({
      snapshot: z.record(z.string(), z.unknown()),
      dryRun: z.boolean().optional().default(true),
      includeSettings: z.boolean().optional().default(true),
      includeHistory: z.boolean().optional().default(true),
    }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Invalid backup restore request.' }); return; }
    const backup = parsed.data.snapshot;
    const requiredArrays = ['credentials', 'models', 'agents', 'objectives', 'tasks', 'usage', 'pricing', 'activity', 'agentLogs', 'pendingApprovals'];
    if (backup.schemaVersion !== 1 || requiredArrays.some((key) => !Array.isArray(backup[key]))) {
      res.status(400).json({ error: 'Backup schema is unsupported or incomplete.' }); return;
    }
    const state = store.getState();
    const backupCredentials = backup.credentials as ProviderCredential[];
    const restorableCredentials = backupCredentials.filter((item) => getSecret(item.id) !== null);
    const credentialIds = new Set(restorableCredentials.map((item) => item.id));
    const preview = {
      credentials: restorableCredentials.length,
      credentialsSkippedWithoutLocalVaultSecret: backupCredentials.length - restorableCredentials.length,
      models: (backup.models as ModelRecord[]).filter((item) => credentialIds.has(item.credentialId)).length,
      agents: (backup.agents as unknown[]).length,
      objectives: (backup.objectives as unknown[]).length,
      tasks: (backup.tasks as unknown[]).length,
      history: parsed.data.includeHistory,
      settings: parsed.data.includeSettings,
      dryRun: parsed.data.dryRun,
    };
    if (parsed.data.dryRun) { res.json({ preview, applied: false }); return; }
    state.credentials = restorableCredentials;
    const restoredModels = (backup.models as ModelRecord[]).filter((item) => credentialIds.has(item.credentialId));
    const restoredModelIds = new Set(restoredModels.map((item) => item.id));
    state.models = restoredModels.map((item) => ({
      ...item,
      fallbackModelId: item.fallbackModelId && restoredModelIds.has(item.fallbackModelId) ? item.fallbackModelId : null,
    }));
    state.agents = (backup.agents as AgentInstance[]).map((agent) => ({
      ...agent,
      assignedModelId: agent.assignedModelId && restoredModelIds.has(agent.assignedModelId) ? agent.assignedModelId : null,
      assignedCredentialId: agent.assignedCredentialId && credentialIds.has(agent.assignedCredentialId) ? agent.assignedCredentialId : null,
      status: agent.status === 'offline' || agent.status === 'retiring' ? agent.status : 'idle',
      currentTaskId: null,
    }));
    normalizeModelRoleAssignments(state.models);
    detachIneligibleAgents(state.agents, state.models);
    state.objectives = backup.objectives as ObjectiveRecord[];
    state.tasks = (backup.tasks as TaskRecord[]).map((task) =>
      task.status === 'in-progress'
        ? { ...task, status: 'queued', assignedAgentId: null, lastError: 'Recovered from backup; queued for execution.' }
        : task,
    );
    state.pricing = backup.pricing as PricingVersion[];
    if (parsed.data.includeHistory) {
      state.usage = backup.usage as typeof state.usage;
      state.activity = backup.activity as typeof state.activity;
      state.agentLogs = backup.agentLogs as typeof state.agentLogs;
      state.pendingApprovals = (backup.pendingApprovals as typeof state.pendingApprovals).map((approval) =>
        approval.status === 'pending'
          ? { ...approval, status: 'denied', resolvedAt: new Date().toISOString() }
          : approval,
      );
    }
    if (parsed.data.includeSettings && backup.settings && typeof backup.settings === 'object') {
      state.settings = { ...state.settings, ...(backup.settings as typeof state.settings) };
    }
    if (parsed.data.includeSettings) {
      state.onboardingCompleted = Boolean(backup.onboardingCompleted);
      state.onboardingCompletedAt = typeof backup.onboardingCompletedAt === 'string' ? backup.onboardingCompletedAt : null;
    }
    store.recordActivity({ type: 'config.updated', summary: 'Restored Agentic backup', detail: 'Restored application state; credential secrets were retained only when matching local vault entries existed.' });
    store.commit();
    res.json({ preview, applied: true });
  });

  // Project resources
  app.get('/api/resources', async (req, res) => {
    if (!isLocalProjectRequest(req)) {
      res.status(403).json({ error: 'Project resources are restricted to local requests.' });
      return;
    }
    try {
      const root = fs.realpathSync(path.resolve(store.getState().settings.projectRootPath));
      const resourcesPath = path.join(root, '.agentic', 'resources');
      if (!fs.existsSync(resourcesPath)) {
        res.json({ resources: [] });
        return;
      }
      const stat = fs.statSync(resourcesPath);
      if (!stat.isDirectory()) {
        res.status(400).json({ error: '.agentic/resources is not a directory.' });
        return;
      }
      const resources = await listProjectFiles('.agentic/resources');
      res.json({ resources });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Could not list project resources.' });
    }
  });

  // Multimodal project media perception
  app.post('/api/media/inspect', async (req, res) => {
    if (!isLocalProjectRequest(req)) {
      res.status(403).json({ ok: false, error: 'Media inspection is restricted to local requests.' });
      return;
    }
    const parsed = z.object({
      path: z.string().trim().min(1).max(500),
      prompt: z.string().trim().max(4000).optional().default('Analyze this media and report observable details, important content, and uncertainty.'),
      modelId: z.string().trim().min(1).max(200).optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || 'Invalid media inspection request.' });
      return;
    }
    try {
      const state = store.getState();
      const media = await prepareProjectMedia(parsed.data.path);
      const candidates = state.models
        .filter((item) => item.enabled && (!parsed.data.modelId || item.id === parsed.data.modelId || item.modelId === parsed.data.modelId))
        .filter((item) => state.credentials.some((credential) => credential.id === item.credentialId && credential.enabled))
        .sort((a, b) => a.priority - b.priority || a.displayName.localeCompare(b.displayName));
      const needsVision = media.mediaType === 'image' || media.mediaType === 'video';
      const includesAudio = media.parts.some((part) => part.kind === 'audio');
      const compatible = candidates.filter((item) =>
        (!needsVision || item.capabilities.includes('vision')) &&
        (!includesAudio || item.provider === 'google-gemini'),
      );
      const model = parsed.data.modelId ? candidates[0] : compatible[0];
      if (!model) {
        res.status(400).json({
          ok: false,
          error: includesAudio
            ? 'No enabled Gemini model with an enabled credential is available for this audio input. Select a Gemini model or choose another media file.'
            : needsVision
              ? 'No enabled vision-capable model is available. Enable the vision capability on a configured model or specify a compatible model with --model.'
              : 'No enabled model with an enabled credential is available for media perception.',
        });
        return;
      }
      const credential = state.credentials.find((item) => item.id === model.credentialId);
      const apiKey = credential ? getSecret(credential.id) : null;
      if (!credential || !apiKey) {
        res.status(400).json({ ok: false, error: 'The selected model credential has no readable secret in the local vault.' });
        return;
      }
      const content: ProviderMessagePart[] = [
        { kind: 'text', text: parsed.data.prompt },
        ...media.parts,
      ];
      const result = await runAgentCompletionCall({
        provider: model.provider,
        apiKey,
        baseUrl: credential.baseUrl,
        modelId: model.modelId,
        messages: [
          { role: 'system', content: 'You are Agentic Systems multimodal perception. Analyze only the supplied media. Distinguish direct observations from inference, include video timestamps when available, and state limitations rather than inventing details.' },
          { role: 'user', content },
        ],
        allowLoopback: state.settings.security.allowCustomLoopbackEndpoints,
        timeoutMs: state.settings.runtime.requestTimeoutSeconds * 1000,
      });
      credential.requestCount += 1;
      const { costUsd } = calculateUsageCost({
        provider: credential.provider,
        modelId: model.modelId,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedTokens: result.cachedTokens,
      }, state.pricing);
      if (result.ok) {
        credential.lastSuccessAt = new Date().toISOString();
        credential.status = 'connected';
        credential.lastError = null;
      } else {
        if (result.rateLimited) {
          credential.rateLimitHits += 1;
          credential.status = 'rate-limited';
        } else {
          credential.failedRequests += 1;
          credential.status = 'error';
        }
        credential.lastError = result.error;
      }
      store.recordUsage({
        provider: credential.provider,
        credentialId: credential.id,
        modelId: model.modelId,
        agentId: null,
        taskId: null,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedTokens: result.cachedTokens,
        totalTokens: result.inputTokens + result.outputTokens,
        costUsd,
        costSource: costUsd === null ? 'unpriced' : result.usageSource,
        usageSource: result.usageSource,
        latencyMs: result.latencyMs,
        status: result.ok ? 'ok' : result.rateLimited ? 'rate-limited' : 'error',
        errorMessage: result.error,
      });
      if (!result.ok) {
        store.recordActivity({
          type: result.rateLimited ? 'provider.rate-limit' : 'provider.error',
          severity: result.rateLimited ? 'warning' : 'error',
          summary: `Media perception failed for ${media.path}`,
          detail: result.error ?? media.note,
          provider: credential.provider,
          modelId: model.modelId,
          credentialId: credential.id,
        });
      }
      store.commit();
      res.json({
        ok: result.ok,
        path: media.path,
        mediaType: media.mediaType,
        note: media.note,
        model: { id: model.id, provider: model.provider, modelId: model.modelId, displayName: model.displayName },
        analysis: result.text,
        error: result.error,
        usage: { inputTokens: result.inputTokens, outputTokens: result.outputTokens, totalTokens: result.inputTokens + result.outputTokens, costUsd, latencyMs: result.latencyMs },
      });
    } catch (error) {
      res.status(400).json({ ok: false, error: error instanceof Error ? error.message : 'Media inspection failed.' });
    }
  });

  // Project workspace selection and initialization
  app.post('/api/project/open', (req, res) => {
    if (!isLocalProjectRequest(req)) {
      res.status(403).json({ error: 'Project selection is restricted to local requests.' });
      return;
    }
    const parsed = z.object({ path: z.string().trim().min(1).max(2000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'A project directory path is required.' });
      return;
    }
    try {
      const resolved = fs.realpathSync(path.resolve(parsed.data.path));
      if (!fs.statSync(resolved).isDirectory()) {
        res.status(400).json({ error: 'The selected project path is not a directory.' });
        return;
      }
      const state = store.getState();
      const previous = state.settings.projectRootPath;
      state.settings.projectRootPath = resolved;
      store.recordActivity({
        type: 'config.updated',
        summary: 'Active project workspace changed',
        detail: `Project root changed from ${previous} to ${resolved}.`,
      });
      store.commit();
      res.json({ projectRootPath: resolved });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Could not open the selected project directory.' });
    }
  });

  app.post('/api/project/init', async (req, res) => {
    if (!isLocalProjectRequest(req)) {
      res.status(403).json({ error: 'Project initialization is restricted to local requests.' });
      return;
    }
    if (!store.getState().settings.projectPermissions.allowFileWrites) {
      res.status(403).json({ error: 'Project file writes are disabled in Settings.' });
      return;
    }
    const parsed = z.object({ template: z.enum(['default']).optional().default('default') }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid project initialization template.' });
      return;
    }
    try {
      const root = fs.realpathSync(path.resolve(store.getState().settings.projectRootPath));
      const agenticDir = path.join(root, '.agentic');
      fs.mkdirSync(agenticDir, { recursive: true });
      const guidancePath = path.join(agenticDir, 'AGENTIC.md');
      if (fs.existsSync(guidancePath)) {
        res.status(409).json({ error: '.agentic/AGENTIC.md already exists. It was not overwritten.' });
        return;
      }
      const content = `# Agentic Project Guidance

This file contains project-specific instructions for Agentic Systems.

## Project conventions

- Inspect the existing project structure and conventions before editing.
- Prefer focused changes that solve the requested task without unrelated refactoring.
- Preserve existing public interfaces unless a change is required.
- Run relevant tests, lint, and build checks after implementation.
- Do not expose secrets, credentials, environment files, or private keys.
- Report assumptions, blockers, and verification results accurately.

## Project-specific instructions

Add architecture decisions, coding standards, test commands, and important constraints below.
`;
      const written = await writeProjectFile('.agentic/AGENTIC.md', content);
      store.recordActivity({
        type: 'config.updated',
        summary: 'Initialized Agentic project guidance',
        detail: 'Created .agentic/AGENTIC.md using the ' + parsed.data.template + ' template.',
      });
      store.commit();
      res.status(201).json({ ...written, template: parsed.data.template });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Project initialization failed.' });
    }
  });

  // Scoped project workspace tools
  app.get('/api/project/files', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Project tools are restricted to local requests.' }); return; }
    try {
      const entries = await listProjectFiles(typeof req.query.path === 'string' ? req.query.path : '');
      res.json({ root: store.getState().settings.projectRootPath, entries });
    } catch (error) {
      res.status(403).json({ error: error instanceof Error ? error.message : 'Project listing failed.' });
    }
  });

  app.get('/api/project/file', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Project tools are restricted to local requests.' }); return; }
    try {
      if (typeof req.query.path !== 'string') {
        res.status(400).json({ error: 'A relative path is required.' });
        return;
      }
      res.json(await readProjectFile(req.query.path));
    } catch (error) {
      res.status(403).json({ error: error instanceof Error ? error.message : 'Project file read failed.' });
    }
  });

  app.put('/api/project/file', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Project tools are restricted to local requests.' }); return; }
    const parsed = z.object({ path: z.string().trim().min(1).max(500), content: z.string().max(1_000_000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project file payload.' });
      return;
    }
    try {
      const result = await writeProjectFile(parsed.data.path, parsed.data.content);
      store.recordActivity({ type: 'config.updated', summary: 'Project file written: ' + result.path, detail: result.bytes + ' bytes written by an authorized local project tool.' });
      store.commit();
      res.json(result);
    } catch (error) {
      res.status(403).json({ error: error instanceof Error ? error.message : 'Project file write failed.' });
    }
  });

  app.post('/api/project/commands', async (req, res) => {
    if (!isLocalProjectRequest(req)) { res.status(403).json({ error: 'Project tools are restricted to local requests.' }); return; }
    const parsed = z.object({ command: z.enum(['node-version', 'npm-version', 'project-build', 'project-lint', 'project-test', 'install-dependencies', 'git-status', 'git-diff']) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select a command from the approved command catalogue.' });
      return;
    }
    try {
      const result = await runProjectCommand(parsed.data.command);
      store.recordActivity({
        type: result.exitCode === 0 ? 'config.updated' : 'provider.error',
        severity: result.exitCode === 0 ? 'info' : 'warning',
        summary: 'Project command ' + parsed.data.command + ' exited with code ' + result.exitCode,
        detail: 'Duration: ' + result.durationMs + 'ms. Output is returned to the caller.',
      });
      store.commit();
      res.status(result.exitCode === 0 ? 200 : 422).json(result);
    } catch (error) {
      res.status(403).json({ error: error instanceof Error ? error.message : 'Project command failed.' });
    }
  });

  // Settings
  app.patch('/api/settings', (req, res) => {
    const parsed = appSettingsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings payload.' });
      return;
    }
    const state = store.getState();
    const patch = parsed.data;
    if (patch.workspaceName !== undefined) state.settings.workspaceName = patch.workspaceName;
    if (patch.projectRootPath !== undefined) state.settings.projectRootPath = patch.projectRootPath;
    if (patch.defaultLocalPort !== undefined) state.settings.defaultLocalPort = patch.defaultLocalPort;
    if (patch.runtime) state.settings.runtime = { ...state.settings.runtime, ...patch.runtime };
    if (patch.spendingLimits) state.settings.spendingLimits = { ...state.settings.spendingLimits, ...patch.spendingLimits };
    if (patch.security) state.settings.security = { ...state.settings.security, ...patch.security };
    if (patch.projectPermissions) {
      state.settings.projectPermissions = normalizeSafetyPermissions(
        state.settings.projectPermissions,
        patch.projectPermissions,
      );
    }
    if (patch.startup) {
      state.settings.startup = {
        ...state.settings.startup,
        ...patch.startup,
        // Never falsely claim Windows startup is configured on non-Windows runtimes
        windowsStartupConfigured:
          process.platform === 'win32'
            ? Boolean(patch.startup.startWithWindows ?? state.settings.startup.startWithWindows)
            : false,
      };
    }
    if (patch.logging) state.settings.logging = { ...state.settings.logging, ...patch.logging };
    if (patch.dashboard) state.settings.dashboard = { ...state.settings.dashboard, ...patch.dashboard };
    if (patch.updates) state.settings.updates = { ...state.settings.updates, ...patch.updates };

    store.recordActivity({
      type: 'config.updated',
      summary: 'Updated runtime and dashboard settings',
    });
    store.commit();
    res.json({ settings: state.settings, snapshot: store.getSnapshot() });
  });

  // Agent safety approvals
  app.get('/api/approvals', (_req, res) => {
    res.json({ approvals: store.getState().pendingApprovals });
  });

  app.post('/api/approvals/:id/approve', (req, res) => {
    const id = getParamId(req);
    const resolved = agentRuntime.resolveApproval(id, 'approved');
    if (!resolved) {
      res.status(404).json({ error: 'Pending approval not found or already resolved.' });
      return;
    }
    res.json({ approved: id, snapshot: store.getSnapshot() });
  });

  app.post('/api/approvals/:id/deny', (req, res) => {
    const id = getParamId(req);
    const resolved = agentRuntime.resolveApproval(id, 'denied');
    if (!resolved) {
      res.status(404).json({ error: 'Pending approval not found or already resolved.' });
      return;
    }
    res.json({ denied: id, snapshot: store.getSnapshot() });
  });

  app.post('/api/activity/clear', (_req, res) => {
    const state = store.getState();
    state.activity = [];
    store.commit();
    res.json({ snapshot: store.getSnapshot() });
  });

  // Donations are processed by the central Cloudflare Worker. No Paystack secret is stored locally.
  const getDonationServiceUrl = (): string | null => {
    const raw = (process.env.DONATION_SERVICE_URL || '').trim();
    if (!raw) return null;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
      return parsed.toString().replace(/\/$/, '');
    } catch {
      return null;
    }
  };

  app.get('/api/donate/config', (_req, res) => {
    const serviceUrl = getDonationServiceUrl();
    const config: DonateConfig = {
      mode: serviceUrl ? 'api' : 'unconfigured',
      paymentUrl: null,
      supportedCurrencies: DONATE_CURRENCIES.map((c) => c.code),
    };
    res.json(config);
  });

  app.post('/api/donate/paystack/initialize', async (req, res) => {
    const parsed = donateInitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid donation details.' });
      return;
    }

    const serviceUrl = getDonationServiceUrl();
    if (!serviceUrl) {
      res.status(503).json({
        error: 'The central donation service is not configured. Set DONATION_SERVICE_URL in the local server environment.',
      });
      return;
    }

    const amountCheck = toPaystackMinorUnits(parsed.data.amount, parsed.data.currency);
    if (!amountCheck.valid) {
      res.status(400).json({ error: amountCheck.error });
      return;
    }

    const localPort = req.socket.localPort || store.getState().settings.defaultLocalPort;
    const callbackUrl = `http://127.0.0.1:${localPort}/`;

    try {
      const upstream = await fetch(`${serviceUrl}/v1/donations/initialize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: parsed.data.amount,
          currency: parsed.data.currency,
          email: parsed.data.email,
          callbackUrl,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await upstream.json().catch(() => null)) as {
        error?: string;
        authorizationUrl?: string;
        reference?: string;
        amount?: number;
        currency?: string;
      } | null;

      if (!upstream.ok || !data?.authorizationUrl || !data.reference) {
        res.status(upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502).json({
          error: data?.error || 'Unable to initialize Paystack checkout right now.',
        });
        return;
      }

      const urlCheck = validatePaystackUrl(data.authorizationUrl);
      if (!urlCheck.valid) {
        res.status(502).json({ error: 'The donation service returned an unexpected checkout URL.' });
        return;
      }

      res.json({
        authorizationUrl: urlCheck.normalized,
        reference: data.reference,
        amount: data.amount ?? parsed.data.amount,
        currency: data.currency ?? parsed.data.currency,
      });
    } catch {
      res.status(502).json({ error: 'Could not reach the central donation service. Please try again.' });
    }
  });

  app.get('/api/donate/paystack/verify', async (req, res) => {
    const reference = typeof req.query.reference === 'string' ? req.query.reference : '';
    if (!/^agentic_[a-f0-9]{32}$/i.test(reference)) {
      res.status(400).json({ error: 'Invalid donation reference.' });
      return;
    }
    const serviceUrl = getDonationServiceUrl();
    if (!serviceUrl) {
      res.status(503).json({ error: 'The central donation service is not configured.' });
      return;
    }
    try {
      const upstream = await fetch(
        `${serviceUrl}/v1/donations/verify?reference=${encodeURIComponent(reference)}`,
        { signal: AbortSignal.timeout(15_000) },
      );
      const data = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        const error = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
          ? data.error
          : 'Could not verify the donation.';
        res.status(upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502).json({ error });
        return;
      }
      res.json(data);
    } catch {
      res.status(502).json({ error: 'Could not reach the central donation service to verify payment.' });
    }
  });

  // Unknown API routes return clean JSON 404
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Vite middleware in dev, static dist in production.
  // Integration tests spawn the server with cwd = a temp project workspace and set
  // AGENTIC_NO_AUTOSTART=1. In that mode we must not load Vite from the empty cwd
  // (which caused the health check to fail with "fetch failed").
  const apiOnly =
    process.env.AGENTIC_NO_AUTOSTART === '1' ||
    process.env.AGENTIC_API_ONLY === '1';
  const isProd =
    process.env.NODE_ENV === 'production' &&
    fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'));
  if (apiOnly) {
    console.log('[agentic] API-only mode (AGENTIC_NO_AUTOSTART/AGENTIC_API_ONLY); skipping Vite UI middleware.');
  } else if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  // Error boundary
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[Agentic Server Error]', err.message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error.' });
    }
  });

  const port = Number(process.env.PORT) || store.getState().settings.defaultLocalPort;
  store.setServerBinding(host, port);
  agentRuntime.start();

  serverInstance = app.listen(port, host, () => {
    console.log(`Agentic Systems server listening on http://${host}:${port} (local target port: 7331)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Agentic Systems server:', err);
  process.exit(1);
});
