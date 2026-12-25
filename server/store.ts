import { projectRoot } from './workspace.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Response } from 'express';
import { detachIneligibleAgents, normalizeModelRoleAssignments } from './model-routing.ts';
import { isModelEligibleForRole } from '../src/shared/model-role-eligibility.ts';
import { acknowledgeAgentMessage, markAgentMessagesDelivered } from './collaboration.ts';
import type {
  ActivityEvent,
  ActivityEventType,
  AgentInstance,
  AgentLogEntry,
  AgentLogKind,
  AgentMessageRecord,
  WorkspaceFileLock,
  AppSettings,
  DashboardSnapshot,
  ModelRecord,
  ObjectiveRecord,
  PendingApprovalRecord,
  PricingVersion,
  ProviderCredential,
  ProviderKind,
  TaskRecord,
  UsageRecord,
} from '../src/shared/types.ts';
import { getVaultDescriptor } from './vault.ts';
import { canAcquireWorkspaceLock } from './collaboration.ts';

interface PersistedState {
  schemaVersion: number;
  onboardingCompleted: boolean;
  onboardingCompletedAt: string | null;
  credentials: ProviderCredential[];
  models: ModelRecord[];
  agents: AgentInstance[];
  objectives: ObjectiveRecord[];
  tasks: TaskRecord[];
  usage: UsageRecord[];
  pricing: PricingVersion[];
  activity: ActivityEvent[];
  agentLogs: AgentLogEntry[];
  agentMessages: AgentMessageRecord[];
  workspaceLocks: WorkspaceFileLock[];
  pendingApprovals: PendingApprovalRecord[];
  settings: AppSettings;
  lastSavedAt: string | null;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STATE_PATH = path.resolve(DATA_DIR, 'agentic-state.json');
const MAX_ACTIVITY_EVENTS = 2000;
const MAX_USAGE_RECORDS = 5000;
const MAX_AGENT_LOGS = 5000;
const MAX_AGENT_MESSAGES = 10000;
const MAX_PENDING_APPROVALS = 200;

export function createDefaultSettings(): AppSettings {
  return {
    workspaceName: 'Agentic Systems',
    projectRootPath: process.cwd(),
    defaultLocalPort: 7331,
    runtime: {
      maxConcurrentAgents: 12,
      maxInstancesPerModel: 7,
      autoSpawn: true,
      autoRoleSwitch: true,
      persistentRecovery: true,
      idleRetirement: true,
      idleTimeoutMinutes: 15,
      requestTimeoutSeconds: 60,
      retryMaxAttempts: 3,
    },
    spendingLimits: {
      dailyUsd: null,
      monthlyUsd: null,
      dailyTokens: null,
      alertThresholdPercent: 80,
    },
    security: {
      bindLocalhostOnly: true,
      requireConfirmOnDelete: true,
      allowCustomLoopbackEndpoints: false,
    },
    projectPermissions: {
      approvalMode: 'destructive-only',
      allowDestructiveWithoutApproval: false,
      allowFileReads: true,
      allowFileWrites: true,
      allowCommandExecution: false,
      allowDependencyInstall: false,
      allowGitOperations: false,
    },
    startup: {
      startWithWindows: false,
      windowsStartupConfigured: false,
      autoOpenBrowser: true,
      resumeTasksOnLaunch: true,
    },
    logging: {
      level: 'info',
      retainDays: 30,
      includeProviderMetadata: true,
    },
    dashboard: {
      compactDensity: false,
      relativeTimestamps: true,
      pauseLiveStreamWhenHidden: true,
    },
    updates: {
      channel: 'stable',
      autoCheck: false,
      lastCheckedAt: null,
    },
  };
}

const TEAM = ['coordinator', 'architect', 'researcher', 'developer', 'reviewer', 'tester', 'debugger'] as const;

/** Every core role always has an agent, so a task never stalls because a role is empty. */
/** No agent sits without a model: the role chosen in the dashboard wins, then the least used one. */
export function assignMissingModels(state: Pick<PersistedState, 'agents' | 'models' | 'credentials'>): void {
  const usable = state.models.filter((model) => model.enabled && model.available && state.credentials.some((c) => c.id === model.credentialId && c.enabled));
  const load = (id: string) => state.agents.filter((agent) => agent.assignedModelId === id).length;
  for (const agent of state.agents) {
    if (agent.assignedModelId || agent.status === 'retiring') continue;
    const fits = usable.filter((model) => isModelEligibleForRole(model, agent.role));
    const [best] = fits.sort((a, b) => Number(b.assignedRole === agent.role) - Number(a.assignedRole === agent.role) || load(a.id) - load(b.id) || a.priority - b.priority);
    if (!best) continue;
    agent.assignedModelId = best.id;
    agent.assignedCredentialId = best.credentialId;
  }
}

export function seedTeam(state: PersistedState): boolean {
  const missing = TEAM.filter((role) => !state.agents.some((agent) => agent.role === role && agent.status !== 'retiring'));
  if (!missing.length) return false;
  const now = new Date().toISOString();
  state.agents.push(...missing.map((role): PersistedState['agents'][number] => {
    let id = 'agt_default_' + role;
    while (state.agents.some((agent) => agent.id === id)) id += '_new';
    return {
    id, name: role[0].toUpperCase() + role.slice(1), role,
    assignedModelId: null, assignedCredentialId: null, currentTaskId: null,
    status: 'idle', paused: false, contextNamespace: 'agent/' + id,
    inputTokens: 0, outputTokens: 0, cachedTokens: 0, startedAt: now, executionDurationMs: 0,
    lastActivityAt: now, lastAction: 'Awaiting objective assignment', taskHistory: [],
    createdAt: now, updatedAt: now,
    };
  }));
  return true;
}

function createInitialState(): PersistedState {
  return {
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
    agentMessages: [],
    workspaceLocks: [],
    pendingApprovals: [],
    settings: createDefaultSettings(),
    lastSavedAt: null,
  };
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

export class AgenticStore {
  private state: PersistedState;
  private sseClients = new Set<Response>();
  private boundHost = '0.0.0.0';
  private boundPort = 3000;

  constructor() {
    this.state = this.load();
    seedTeam(this.state);
    assignMissingModels(this.state);
    this.commit();
  }

  setServerBinding(host: string, port: number): void {
    this.boundHost = host;
    this.boundPort = port;
  }

  private load(): PersistedState {
    ensureDataDir();
    if (!fs.existsSync(STATE_PATH)) {
      const fresh = createInitialState();
      this.persist(fresh);
      return fresh;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8')) as Partial<PersistedState>;
      const defaults = createDefaultSettings();
      const loaded: PersistedState = {
        schemaVersion: 1,
        onboardingCompleted: Boolean(raw.onboardingCompleted),
        onboardingCompletedAt: raw.onboardingCompletedAt ?? null,
        credentials: Array.isArray(raw.credentials) ? raw.credentials : [],
        models: Array.isArray(raw.models) ? raw.models : [],
        agents: Array.isArray(raw.agents) ? raw.agents : [],
        objectives: Array.isArray(raw.objectives) ? raw.objectives : [],
        tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
        usage: Array.isArray(raw.usage) ? raw.usage : [],
        pricing: Array.isArray(raw.pricing) ? raw.pricing : [],
        activity: Array.isArray(raw.activity) ? raw.activity : [],
        agentLogs: Array.isArray(raw.agentLogs) ? raw.agentLogs : [],
        agentMessages: Array.isArray(raw.agentMessages) ? raw.agentMessages : [],
        workspaceLocks: Array.isArray(raw.workspaceLocks) ? raw.workspaceLocks : [],
        pendingApprovals: Array.isArray(raw.pendingApprovals) ? raw.pendingApprovals : [],
        settings: {
          ...defaults,
          ...(raw.settings ?? {}),
          runtime: { ...defaults.runtime, ...(raw.settings?.runtime ?? {}) },
          spendingLimits: { ...defaults.spendingLimits, ...(raw.settings?.spendingLimits ?? {}) },
          security: { ...defaults.security, ...(raw.settings?.security ?? {}) },
          projectPermissions: {
            ...defaults.projectPermissions,
            ...(raw.settings?.projectPermissions ?? {}),
            approvalMode:
              raw.settings?.projectPermissions?.approvalMode ??
              (raw.settings?.projectPermissions?.allowDestructiveWithoutApproval ? 'autonomous' : 'destructive-only'),
            allowDestructiveWithoutApproval: Boolean(
              raw.settings?.projectPermissions?.allowDestructiveWithoutApproval ??
                raw.settings?.projectPermissions?.approvalMode === 'autonomous',
            ),
          },
          startup: {
            ...defaults.startup,
            ...(raw.settings?.startup ?? {}),
            // Honestly reflect actual OS capability: Windows startup is never configured on non-Windows hosts
            windowsStartupConfigured:
              process.platform === 'win32' ? Boolean(raw.settings?.startup?.windowsStartupConfigured) : false,
          },
          logging: { ...defaults.logging, ...(raw.settings?.logging ?? {}) },
          dashboard: { ...defaults.dashboard, ...(raw.settings?.dashboard ?? {}) },
          updates: { ...defaults.updates, ...(raw.settings?.updates ?? {}) },
        },
        lastSavedAt: raw.lastSavedAt ?? null,
      };
      normalizeModelRoleAssignments(loaded.models);
      detachIneligibleAgents(loaded.agents, loaded.models);
      return loaded;
    } catch {
      const fresh = createInitialState();
      this.persist(fresh);
      return fresh;
    }
  }

  private persist(target: PersistedState = this.state): void {
    ensureDataDir();
    target.lastSavedAt = new Date().toISOString();
    const tmpPath = `${STATE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(target, null, 2), { mode: 0o600 });
    fs.renameSync(tmpPath, STATE_PATH);
  }

  getSnapshot(): DashboardSnapshot {
    const vault = getVaultDescriptor();
    return {
      schemaVersion: this.state.schemaVersion,
      onboardingCompleted: this.state.onboardingCompleted,
      onboardingCompletedAt: this.state.onboardingCompletedAt,
      credentials: this.state.credentials,
      models: this.state.models,
      agents: this.state.agents,
      objectives: this.state.objectives,
      tasks: this.state.tasks,
      usage: this.state.usage,
      pricing: this.state.pricing,
      activity: this.state.activity.slice(0, 500),
      agentLogs: this.state.agentLogs.slice(0, 500).map((log) => (log.content && log.content.length > 2000 ? { ...log, content: log.content.slice(0, 2000) } : log)),
      agentMessages: this.state.agentMessages.slice(0, 500),
      workspaceLocks: this.state.workspaceLocks,
      pendingApprovals: this.state.pendingApprovals,
      settings: this.state.settings,
      environment: {
        platform: process.platform,
        nodeVersion: process.version,
        boundHost: this.boundHost,
        boundPort: this.boundPort,
        targetLocalPort: this.state.settings.defaultLocalPort,
        credentialStorageBackend: vault.backend,
        credentialStorageLabel: vault.label,
        windowsStartupSupported: process.platform === 'win32',
        cliVersion: '0.1.0',
        persistencePath: 'data/agentic-state.json',
        lastSavedAt: this.state.lastSavedAt,
      },
      serverTime: new Date().toISOString(),
    };
  }

  getState(): PersistedState {
    return this.state;
  }

  commit(): void {
    // Default agents adopt the first usable model until the user picks another.
    for (const agent of this.state.agents) {
      const model = this.state.models.find((item) => item.enabled && item.available && isModelEligibleForRole(item, agent.role));
      if (!model || agent.assignedModelId || !agent.id.startsWith('agt_default_')) continue;
      agent.assignedModelId = model.id;
      agent.assignedCredentialId = model.credentialId;
    }
    this.persist();
    this.broadcast('state:updated', this.getSnapshot());
  }

  recordActivity(entry: {
    type: ActivityEventType;
    severity?: 'info' | 'warning' | 'error';
    summary: string;
    detail?: string | null;
    agentId?: string | null;
    provider?: ProviderKind | null;
    modelId?: string | null;
    taskId?: string | null;
    credentialId?: string | null;
  }): ActivityEvent {
    const event: ActivityEvent = {
      id: `evt_${crypto.randomUUID().slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      type: entry.type,
      severity: entry.severity ?? 'info',
      summary: entry.summary,
      detail: entry.detail ?? null,
      agentId: entry.agentId ?? null,
      provider: entry.provider ?? null,
      modelId: entry.modelId ?? null,
      taskId: entry.taskId ?? null,
      credentialId: entry.credentialId ?? null,
    };
    this.state.activity.unshift(event);
    if (this.state.activity.length > MAX_ACTIVITY_EVENTS) {
      this.state.activity = this.state.activity.slice(0, MAX_ACTIVITY_EVENTS);
    }
    return event;
  }

  recordUsage(entry: Omit<UsageRecord, 'id' | 'timestamp'>): UsageRecord {
    const record: UsageRecord = {
      id: `use_${crypto.randomUUID().slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    };
    this.state.usage.unshift(record);
    if (this.state.usage.length > MAX_USAGE_RECORDS) {
      this.state.usage = this.state.usage.slice(0, MAX_USAGE_RECORDS);
    }
    return record;
  }

  recordAgentLog(entry: {
    agentId: string;
    taskId?: string | null;
    kind: AgentLogKind;
    summary: string;
    content?: string | null;
    metadata?: Record<string, string | number | boolean | null> | null;
  }): AgentLogEntry {
    const record: AgentLogEntry = {
      id: `log_${crypto.randomUUID().slice(0, 12)}`,
      timestamp: new Date().toISOString(),
      agentId: entry.agentId,
      taskId: entry.taskId ?? null,
      kind: entry.kind,
      summary: entry.summary,
      content: entry.content ?? null,
      metadata: entry.metadata ?? null,
    };
    this.state.agentLogs.unshift(record);
    if (this.state.agentLogs.length > MAX_AGENT_LOGS) {
      this.state.agentLogs = this.state.agentLogs.slice(0, MAX_AGENT_LOGS);
    }
    return record;
  }

  recordAgentMessage(entry: Omit<AgentMessageRecord, 'id' | 'createdAt' | 'deliveryStatus' | 'deliveredAt' | 'lastDeliveredAt' | 'deliveryAttempts' | 'acknowledgedAt' | 'acknowledgementNote'> & Partial<Pick<AgentMessageRecord, 'deliveryStatus' | 'deliveredAt' | 'lastDeliveredAt' | 'deliveryAttempts' | 'acknowledgedAt' | 'acknowledgementNote'>>): AgentMessageRecord {
    const createdAt = new Date().toISOString();
    const direct = Boolean(entry.toAgentId);
    const record: AgentMessageRecord = {
      id: `msg_${crypto.randomUUID().slice(0, 12)}`,
      ...entry,
      createdAt,
      deliveryStatus: entry.deliveryStatus ?? (direct ? 'pending' : 'delivered'),
      deliveredAt: entry.deliveredAt ?? (direct ? null : createdAt),
      lastDeliveredAt: entry.lastDeliveredAt ?? (direct ? null : createdAt),
      deliveryAttempts: entry.deliveryAttempts ?? (direct ? 0 : 1),
      acknowledgedAt: entry.acknowledgedAt ?? null,
      acknowledgementNote: entry.acknowledgementNote ?? null,
    };
    this.state.agentMessages.unshift(record);
    if (this.state.agentMessages.length > MAX_AGENT_MESSAGES) this.state.agentMessages = this.state.agentMessages.slice(0, MAX_AGENT_MESSAGES);
    return record;
  }

  markAgentMessagesDelivered(messageIds: string[], recipientAgentId: string, recipientTaskId?: string | null): number {
    const ids = new Set(messageIds);
    const selected = this.state.agentMessages.filter((message) => ids.has(message.id));
    return markAgentMessagesDelivered(selected, recipientAgentId, new Date().toISOString(), recipientTaskId).length;
  }

  acknowledgeAgentMessage(messageId: string, recipientAgentId: string, usageNote: string, recipientTaskId?: string | null): boolean {
    return acknowledgeAgentMessage(this.state.agentMessages, messageId, recipientAgentId, new Date().toISOString(), usageNote, recipientTaskId);
  }

  acquireWorkspaceLock(entry: Omit<WorkspaceFileLock, 'acquiredAt'>): { acquired: boolean; lock: WorkspaceFileLock | null } {
    const folder = projectRoot();
    const inThisFolder = this.state.workspaceLocks.filter((lock) => lock.folder === folder);
    const existing = inThisFolder.find((lock) => lock.path === entry.path);
    if (!canAcquireWorkspaceLock(inThisFolder, entry.path, entry.taskId)) return { acquired: false, lock: existing ?? null };
    if (existing) return { acquired: true, lock: existing };
    const lock: WorkspaceFileLock = { ...entry, folder, acquiredAt: new Date().toISOString() };
    this.state.workspaceLocks.push(lock);
    return { acquired: true, lock };
  }

  releaseWorkspaceLocks(taskId: string): void {
    this.state.workspaceLocks = this.state.workspaceLocks.filter((lock) => lock.taskId !== taskId);
  }

  recordPendingApproval(
    entry: Omit<PendingApprovalRecord, 'id' | 'status' | 'createdAt' | 'resolvedAt'>,
  ): PendingApprovalRecord {
    const record: PendingApprovalRecord = {
      id: `apr_${crypto.randomUUID().slice(0, 10)}`,
      ...entry,
      status: 'pending',
      createdAt: new Date().toISOString(),
      resolvedAt: null,
    };
    this.state.pendingApprovals.unshift(record);
    if (this.state.pendingApprovals.length > MAX_PENDING_APPROVALS) {
      this.state.pendingApprovals = this.state.pendingApprovals.slice(0, MAX_PENDING_APPROVALS);
    }
    return record;
  }

  attachSseClient(res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    this.sseClients.add(res);
    this.sendToClient(res, 'init', this.getSnapshot());

    const heartbeat = setInterval(() => {
      if (res.writableEnded) {
        clearInterval(heartbeat);
        this.sseClients.delete(res);
        return;
      }
      this.sendToClient(res, 'heartbeat', { timestamp: new Date().toISOString() });
    }, 25_000);

    res.on('close', () => {
      clearInterval(heartbeat);
      this.sseClients.delete(res);
    });
  }

  private sendToClient(res: Response, event: string, data: unknown): void {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  }

  private broadcast(event: string, data: unknown): void {
    for (const client of this.sseClients) {
      if (client.writableEnded) {
        this.sseClients.delete(client);
        continue;
      }
      this.sendToClient(client, event, data);
    }
  }
}

export const store = new AgenticStore();
