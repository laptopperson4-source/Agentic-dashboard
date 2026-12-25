export type ProviderKind =
  | 'openai-compatible'
  | 'google-gemini'
  | 'groq'
  | 'openrouter'
  | 'nvidia-nim'
  | 'cloudflare-ai'
  | 'custom';

export type CredentialStatus = 'unverified' | 'connected' | 'error' | 'rate-limited' | 'disabled';

export type ModelCapability =
  | 'reasoning'
  | 'coding'
  | 'general-text'
  | 'vision'
  | 'tool-calling'
  | 'long-context'
  | 'audio-input'
  | 'audio-output'
  | 'transcription'
  | 'classification'
  | 'embeddings';

export type AgentStatus =
  | 'working'
  | 'thinking'
  | 'researching'
  | 'testing'
  | 'waiting'
  | 'blocked'
  | 'idle'
  | 'retiring'
  | 'offline';

export type ModelAssignedRole = AgentRole | 'helper';

export type AgentRole =
  | 'architect'
  | 'researcher'
  | 'developer'
  | 'reviewer'
  | 'tester'
  | 'debugger'
  | 'coordinator';

export type TaskStatus =
  | 'queued'
  | 'in-progress'
  | 'blocked'
  | 'paused'
  | 'completed'
  | 'failed';

export type UsageSource = 'provider-reported' | 'locally-estimated';

export type ActivityEventType =
  | 'agent.created'
  | 'agent.retired'
  | 'agent.updated'
  | 'agent.logged'
  | 'model.assigned'
  | 'model.fallback'
  | 'model.discovered'
  | 'model.updated'
  | 'task.created'
  | 'task.started'
  | 'task.updated'
  | 'task.completed'
  | 'task.failed'
  | 'objective.created'
  | 'credential.created'
  | 'credential.updated'
  | 'credential.verified'
  | 'credential.deleted'
  | 'provider.error'
  | 'provider.rate-limit'
  | 'runtime.recovery'
  | 'config.updated'
  | 'pricing.updated'
  | 'onboarding.completed'
  | 'approval.requested'
  | 'approval.resolved';

export type NavSection =
  | 'overview'
  | 'intelligence'
  | 'models'
  | 'workforce'
  | 'tasks'
  | 'usage'
  | 'activity'
  | 'cli'
  | 'settings'
  | 'donate';

export type DonateCurrency = 'NGN' | 'USD' | 'GHS' | 'ZAR' | 'KES';

export interface DonateCurrencyMeta {
  code: DonateCurrency;
  symbol: string;
  label: string;
  minAmount: number;
  presets: number[];
}

export const DONATE_CURRENCIES: DonateCurrencyMeta[] = [
  { code: 'NGN', symbol: '₦', label: 'NGN — Nigerian Naira', minAmount: 100, presets: [1000, 2500, 5000, 10000] },
  { code: 'USD', symbol: '$', label: 'USD — US Dollar', minAmount: 1, presets: [5, 10, 25, 50] },
  { code: 'GHS', symbol: '₵', label: 'GHS — Ghanaian Cedi', minAmount: 5, presets: [20, 50, 100, 250] },
  { code: 'ZAR', symbol: 'R', label: 'ZAR — South African Rand', minAmount: 10, presets: [50, 100, 250, 500] },
  { code: 'KES', symbol: 'KSh', label: 'KES — Kenyan Shilling', minAmount: 50, presets: [250, 500, 1000, 2500] },
];

export interface DonateConfig {
  mode: 'api' | 'link' | 'unconfigured';
  paymentUrl: string | null;
  supportedCurrencies: DonateCurrency[];
}

export interface DonateVerificationResult {
  verified: boolean;
  status: string;
  reference?: string;
  amount?: number;
  currency?: string;
  paidAt?: string | null;
  channel?: string | null;
}


export interface ProviderMeta {
  kind: ProviderKind;
  label: string;
  defaultBaseUrl: string;
  supportsDiscovery: boolean;
  requiresBaseUrl: boolean;
  requiresAccountId?: boolean;
  notes: string;
}

export const PROVIDER_CATALOG: ProviderMeta[] = [
  {
    kind: 'google-gemini',
    label: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    supportsDiscovery: true,
    requiresBaseUrl: false,
    notes: 'Discovers models via the Gemini REST models endpoint using the stored credential.',
  },
  {
    kind: 'openai-compatible',
    label: 'OpenAI-compatible',
    defaultBaseUrl: 'https://api.openai.com/v1',
    supportsDiscovery: true,
    requiresBaseUrl: false,
    notes: 'Works with OpenAI and any endpoint implementing /models and /chat/completions.',
  },
  {
    kind: 'groq',
    label: 'Groq',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    supportsDiscovery: true,
    requiresBaseUrl: false,
    notes: 'OpenAI-compatible inference endpoint with model discovery via /models.',
  },
  {
    kind: 'openrouter',
    label: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    supportsDiscovery: true,
    requiresBaseUrl: false,
    notes: 'Unified catalog returning model pricing and context metadata where exposed.',
  },
  {
    kind: 'nvidia-nim',
    label: 'NVIDIA NIM',
    defaultBaseUrl: 'https://integrate.api.nvidia.com/v1',
    supportsDiscovery: true,
    requiresBaseUrl: false,
    notes: 'OpenAI-compatible NIM endpoint; supports custom self-hosted base URLs.',
  },
  {
    kind: 'cloudflare-ai',
    label: 'Cloudflare AI',
    defaultBaseUrl: 'https://api.cloudflare.com/client/v4',
    supportsDiscovery: false,
    requiresBaseUrl: true,
    notes: 'Provide your account-scoped endpoint URL (for example /accounts/<id>/ai/v1).',
  },
  {
    kind: 'custom',
    label: 'Custom API endpoint',
    defaultBaseUrl: '',
    supportsDiscovery: true,
    requiresBaseUrl: true,
    notes: 'Connect any OpenAI-compatible HTTP(S) endpoint exposing /models or /chat/completions.',
  },
];

export const ALL_CAPABILITIES: { id: ModelCapability; label: string }[] = [
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'coding', label: 'Coding' },
  { id: 'general-text', label: 'General text' },
  { id: 'vision', label: 'Vision' },
  { id: 'tool-calling', label: 'Tool calling' },
  { id: 'long-context', label: 'Long context' },
  { id: 'audio-input', label: 'Audio input' },
  { id: 'audio-output', label: 'Audio generation' },
  { id: 'transcription', label: 'Transcription' },
  { id: 'classification', label: 'Classification' },
  { id: 'embeddings', label: 'Embeddings' },
];

export const ALL_AGENT_ROLES: { id: AgentRole; label: string }[] = [
  { id: 'architect', label: 'Architect' },
  { id: 'researcher', label: 'Researcher' },
  { id: 'developer', label: 'Developer' },
  { id: 'reviewer', label: 'Reviewer' },
  { id: 'tester', label: 'Tester' },
  { id: 'debugger', label: 'Debugger' },
  { id: 'coordinator', label: 'Coordinator' },
];

export const ALL_AGENT_STATUSES: { id: AgentStatus; label: string }[] = [
  { id: 'working', label: 'Working' },
  { id: 'thinking', label: 'Thinking' },
  { id: 'researching', label: 'Researching' },
  { id: 'testing', label: 'Testing' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'idle', label: 'Idle' },
  { id: 'retiring', label: 'Retiring' },
  { id: 'offline', label: 'Offline' },
];

export interface ProviderCredential {
  id: string;
  provider: ProviderKind;
  name: string;
  maskedKey: string;
  baseUrl: string;
  enabled: boolean;
  priority: number;
  status: CredentialStatus;
  lastVerifiedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  rateLimitHits: number;
  failedRequests: number;
  requestCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ModelRecord {
  id: string;
  modelId: string;
  displayName: string;
  provider: ProviderKind;
  credentialId: string;
  enabled: boolean;
  isCustom: boolean;
  available: boolean;
  capabilities: ModelCapability[];
  capabilitiesSource: 'provider-reported' | 'user-configured' | 'inferred' | 'unknown';
  contextWindow: number | null;
  preferredRoles: AgentRole[];
  assignedRole: ModelAssignedRole | null;
  /** Whether the role was selected automatically or explicitly by the user. Missing means legacy automatic assignment. */
  roleAssignmentSource?: 'automatic' | 'manual';
  priority: number;
  fallbackModelId: string | null;
  healthStatus: 'healthy' | 'degraded' | 'unreachable' | 'unknown';
  lastCheckedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentTaskHistoryEntry {
  taskId: string;
  title: string;
  status: TaskStatus;
  startedAt: string;
  endedAt: string | null;
  tokensUsed: number;
}

export interface AgentInstance {
  id: string;
  name: string;
  role: AgentRole;
  assignedModelId: string | null;
  assignedCredentialId: string | null;
  currentTaskId: string | null;
  status: AgentStatus;
  paused: boolean;
  contextNamespace: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  startedAt: string;
  executionDurationMs: number;
  lastActivityAt: string;
  lastAction: string;
  taskHistory: AgentTaskHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export type AgentLogKind =
  | 'thought'
  | 'message'
  | 'action'
  | 'tool'
  | 'output'
  | 'error'
  | 'system';

export const ALL_AGENT_LOG_KINDS: { id: AgentLogKind; label: string }[] = [
  { id: 'message', label: 'Message' },
  { id: 'thought', label: 'Thought' },
  { id: 'action', label: 'Action' },
  { id: 'tool', label: 'Tool call' },
  { id: 'output', label: 'Output' },
  { id: 'error', label: 'Error' },
  { id: 'system', label: 'System' },
];

export interface AgentLogEntry {
  id: string;
  timestamp: string;
  agentId: string;
  taskId: string | null;
  kind: AgentLogKind;
  summary: string;
  content: string | null;
  metadata: Record<string, string | number | boolean | null> | null;
}

export interface AgentMessageRecord {
  id: string;
  objectiveId: string | null;
  taskId: string | null;
  fromAgentId: string;
  toAgentId: string | null;
  kind: 'finding' | 'delegation' | 'handoff' | 'question' | 'answer' | 'result' | 'status' | 'system';
  content: string;
  createdAt: string;
  /** Optional target task for a task-to-task handoff. */
  toTaskId?: string | null;
  /** Direct-message delivery state; legacy persisted records default to pending. */
  deliveryStatus?: 'pending' | 'delivered' | 'acknowledged';
  deliveredAt?: string | null;
  lastDeliveredAt?: string | null;
  deliveryAttempts?: number;
  acknowledgedAt?: string | null;
  acknowledgementNote?: string | null;
}

export interface WorkspaceFileLock {
  folder?: string;
  path: string;
  taskId: string;
  agentId: string;
  acquiredAt: string;
}

export interface ObjectiveRecord {
  /** Folder this task and its follow-up work is confined to. */
  projectRoot?: string;
  id: string;
  title: string;
  description: string;
  decompositionMode: 'provider-decomposed' | 'manual';
  decomposedByModelId: string | null;
  status: 'active' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
}

/** What the runtime observed while a task ran; used to decide completion. */
export interface TaskEvidence {
  createdFiles?: Array<{ path: string; absolutePath: string; bytes: number; sha256: string; sequence: number }>;
  files: Array<{ path: string; beforeHash: string | null; afterHash: string; sequence: number }>;
  commands: Array<{ command: string; exitCode: number; sequence: number; outputTail: string }>;
  inspected: string[];
  toolErrors: Array<{ tool: string; target: string; message: string }>;
  sequence: number;
}

export interface TaskRecord {
  projectRoot?: string;
  evidence?: TaskEvidence;
  /** Number of automatic fix rounds that led to this task. */
  fixRound?: number;
  /** Set on a rejected check that was replaced by a re-check task. */
  supersededByTaskId?: string;
  id: string;
  objectiveId: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  assignedAgentId: string | null;
  dependsOnTaskIds: string[];
  requiredRole: AgentRole | null;
  inputTokens: number;
  outputTokens: number;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  result?: string | null;
  attemptCount?: number;
  maxAttempts?: number;
  parentTaskId?: string | null;
  delegatedByAgentId?: string | null;
  useHelperPool?: boolean;
  runAfterFailures?: boolean;
  dispatchReason?: string | null;
}

export interface UsageRecord {
  id: string;
  timestamp: string;
  provider: ProviderKind;
  credentialId: string;
  modelId: string;
  agentId: string | null;
  taskId: string | null;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number | null;
  costSource: UsageSource | 'unpriced';
  usageSource: UsageSource;
  latencyMs: number | null;
  status: 'ok' | 'rate-limited' | 'error';
  errorMessage: string | null;
}

export interface PricingVersion {
  id: string;
  provider: ProviderKind;
  modelId: string;
  version: number;
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
  cachedInputPerMillionUsd: number | null;
  currency: 'USD';
  sourceNote: string;
  effectiveFrom: string;
  updatedAt: string;
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  type: ActivityEventType;
  severity: 'info' | 'warning' | 'error';
  summary: string;
  detail: string | null;
  agentId: string | null;
  provider: ProviderKind | null;
  modelId: string | null;
  taskId: string | null;
  credentialId: string | null;
}

export interface SpendingLimits {
  dailyUsd: number | null;
  monthlyUsd: number | null;
  dailyTokens: number | null;
  alertThresholdPercent: number;
}

export interface RuntimeSettings {
  maxConcurrentAgents: number;
  maxInstancesPerModel: number;
  autoSpawn: boolean;
  autoRoleSwitch: boolean;
  persistentRecovery: boolean;
  idleRetirement: boolean;
  idleTimeoutMinutes: number;
  requestTimeoutSeconds: number;
  retryMaxAttempts: number;
}

export type AgentApprovalMode = 'always' | 'destructive-only' | 'autonomous';

export type AgentActionType =
  | 'list_files'
  | 'read_file'
  | 'inspect_media'
  | 'web_search'
  | 'open_web'
  | 'watch_video'
  | 'list_skills'
  | 'read_skill'
  | 'read_skill_resource'
  | 'create_file'
  | 'write_file'
  | 'run_command'
  | 'install_dependencies'
  | 'install_skill'
  | 'install_skill_dependencies'
  | 'run_skill_script';

export interface PendingApprovalRecord {
  id: string;
  agentId: string;
  agentName: string;
  taskId: string | null;
  actionType: AgentActionType;
  summary: string;
  target: string;
  destructive: boolean;
  reason: string;
  status: 'pending' | 'approved' | 'denied';
  createdAt: string;
  resolvedAt: string | null;
}

export interface ProjectPermissionsSettings {
  approvalMode: AgentApprovalMode;
  allowDestructiveWithoutApproval: boolean;
  allowFileReads: boolean;
  allowFileWrites: boolean;
  allowCommandExecution: boolean;
  allowDependencyInstall: boolean;
  allowGitOperations: boolean;
}

export interface AppSettings {
  workspaceName: string;
  projectRootPath: string;
  defaultLocalPort: number;
  runtime: RuntimeSettings;
  spendingLimits: SpendingLimits;
  security: {
    bindLocalhostOnly: boolean;
    requireConfirmOnDelete: boolean;
    allowCustomLoopbackEndpoints: boolean;
  };
  projectPermissions: ProjectPermissionsSettings;
  startup: {
    startWithWindows: boolean;
    windowsStartupConfigured: boolean;
    autoOpenBrowser: boolean;
    resumeTasksOnLaunch: boolean;
  };
  logging: {
    level: 'error' | 'warn' | 'info' | 'debug';
    retainDays: number;
    includeProviderMetadata: boolean;
  };
  dashboard: {
    compactDensity: boolean;
    relativeTimestamps: boolean;
    pauseLiveStreamWhenHidden: boolean;
  };
  updates: {
    channel: 'stable' | 'beta';
    autoCheck: boolean;
    lastCheckedAt: string | null;
  };
}

export interface EnvironmentInfo {
  platform: string;
  nodeVersion: string;
  boundHost: string;
  boundPort: number;
  targetLocalPort: number;
  credentialStorageBackend: 'local-encrypted-vault';
  credentialStorageLabel: string;
  windowsStartupSupported: boolean;
  cliVersion: string;
  persistencePath: string;
  lastSavedAt: string | null;
}

export interface DashboardSnapshot {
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
  agentMessages?: AgentMessageRecord[];
  workspaceLocks?: WorkspaceFileLock[];
  pendingApprovals: PendingApprovalRecord[];
  settings: AppSettings;
  environment: EnvironmentInfo;
  serverTime: string;
}

export type SSEMessage =
  | { event: 'init'; data: DashboardSnapshot }
  | { event: 'state:updated'; data: DashboardSnapshot }
  | { event: 'heartbeat'; data: { timestamp: string } };
