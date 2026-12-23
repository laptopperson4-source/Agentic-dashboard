import {
  DONATE_CURRENCIES,
  type ActivityEvent,
  type ActivityEventType,
  type AgentActionType,
  type AgentInstance,
  type AgentLogEntry,
  type AgentLogKind,
  type DashboardSnapshot,
  type DonateCurrency,
  type ModelRecord,
  type PricingVersion,
  type ProjectPermissionsSettings,
  type ProviderCredential,
  type ProviderKind,
  type SpendingLimits,
  type TaskRecord,
  type UsageRecord,
} from './types.ts';

export interface OverviewMetrics {
  activeAgents: number;
  idleAgents: number;
  blockedAgents: number;
  offlineAgents: number;
  queuedTasks: number;
  inProgressTasks: number;
  completedTasks: number;
  failedTasks: number;
  blockedTasks: number;
  totalTokensConsumed: number;
  activeTokensInFlight: number;
  connectedProviders: number;
  totalCredentials: number;
  enabledModels: number;
  totalModels: number;
  totalRequests: number;
  rateLimitEvents: number;
  failedRequests: number;
  runtimeHealth: 'nominal' | 'degraded' | 'attention' | 'unconfigured';
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) {
    return '••••';
  }
  if (trimmed.length <= 4) {
    return '••••';
  }
  const suffix = trimmed.slice(-4);
  const prefix = trimmed.length >= 10 && /^[a-zA-Z]{2,4}[-_]/.test(trimmed)
    ? trimmed.slice(0, 3)
    : '';
  return prefix ? `${prefix}••••••••${suffix}` : `••••••••${suffix}`;
}

function isPrivateOrMetadataIpv4(hostname: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) return false;
  const [a, b] = [Number(match[1]), Number(match[2])];
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 0) return true;
  return false;
}

export function validateProviderBaseUrl(
  input: string,
  options: { allowLoopback?: boolean } = {},
): { valid: true; normalized: string } | { valid: false; error: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { valid: false, error: 'Base URL is required.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid HTTP or HTTPS URL.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only http:// and https:// URLs are permitted.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Credentials must not be embedded in the base URL.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';

  if (isLoopback && !options.allowLoopback) {
    return {
      valid: false,
      error: 'Loopback endpoints are blocked by default. Enable custom loopback endpoints in Settings to allow them.',
    };
  }

  if (
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    (!isLoopback && isPrivateOrMetadataIpv4(host))
  ) {
    return {
      valid: false,
      error: 'Private network and cloud metadata addresses are not allowed.',
    };
  }

  const normalized = parsed.toString().replace(/\/+$/, '');
  return { valid: true, normalized };
}

export function sortCredentialsByPriority(credentials: ProviderCredential[]): ProviderCredential[] {
  return [...credentials].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.name.localeCompare(b.name);
  });
}

export function sortModelsByPriority(models: ModelRecord[]): ModelRecord[] {
  return [...models].sort((a, b) => {
    if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.displayName.localeCompare(b.displayName);
  });
}

export function getLatestPricing(
  pricing: PricingVersion[],
  provider: ProviderKind,
  modelId: string,
): PricingVersion | null {
  const matches = pricing.filter(
    (entry) => entry.provider === provider && entry.modelId === modelId,
  );
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.version - a.version);
  return matches[0];
}

export function calculateUsageCost(
  params: {
    provider: ProviderKind;
    modelId: string;
    inputTokens: number;
    outputTokens: number;
    cachedTokens?: number;
  },
  pricing: PricingVersion[],
): { costUsd: number | null; pricingVersion: PricingVersion | null } {
  const latest = getLatestPricing(pricing, params.provider, params.modelId);
  if (!latest) {
    return { costUsd: null, pricingVersion: null };
  }
  const cached = Math.max(0, Math.min(params.cachedTokens ?? 0, params.inputTokens));
  const uncachedInput = Math.max(0, params.inputTokens - cached);
  const inputCost = (uncachedInput / 1_000_000) * latest.inputPerMillionUsd;
  const cachedRate = latest.cachedInputPerMillionUsd ?? latest.inputPerMillionUsd;
  const cachedCost = (cached / 1_000_000) * cachedRate;
  const outputCost = (Math.max(0, params.outputTokens) / 1_000_000) * latest.outputPerMillionUsd;
  const total = Math.round((inputCost + cachedCost + outputCost) * 1_000_000) / 1_000_000;
  return { costUsd: total, pricingVersion: latest };
}

export function computeObjectiveProgress(tasks: TaskRecord[], objectiveId: string): {
  total: number;
  completed: number;
  inProgress: number;
  blocked: number;
  failed: number;
  queued: number;
  ratio: number | null;
} {
  const scoped = tasks.filter((t) => t.objectiveId === objectiveId);
  const total = scoped.length;
  if (total === 0) {
    return { total: 0, completed: 0, inProgress: 0, blocked: 0, failed: 0, queued: 0, ratio: null };
  }
  const completed = scoped.filter((t) => t.status === 'completed').length;
  const inProgress = scoped.filter((t) => t.status === 'in-progress').length;
  const blocked = scoped.filter((t) => t.status === 'blocked').length;
  const failed = scoped.filter((t) => t.status === 'failed').length;
  const queued = scoped.filter((t) => t.status === 'queued').length;
  return {
    total,
    completed,
    inProgress,
    blocked,
    failed,
    queued,
    ratio: completed / total,
  };
}

export function computeOverviewMetrics(snapshot: DashboardSnapshot): OverviewMetrics {
  const activeStatuses = new Set<AgentInstance['status']>([
    'working',
    'thinking',
    'researching',
    'testing',
    'waiting',
  ]);
  const activeAgents = snapshot.agents.filter((a) => activeStatuses.has(a.status) && !a.paused).length;
  const idleAgents = snapshot.agents.filter((a) => a.status === 'idle' || (a.paused && a.status !== 'offline' && a.status !== 'retiring')).length;
  const blockedAgents = snapshot.agents.filter((a) => a.status === 'blocked').length;
  const offlineAgents = snapshot.agents.filter((a) => a.status === 'offline' || a.status === 'retiring').length;

  const queuedTasks = snapshot.tasks.filter((t) => t.status === 'queued').length;
  const inProgressTasks = snapshot.tasks.filter((t) => t.status === 'in-progress').length;
  const completedTasks = snapshot.tasks.filter((t) => t.status === 'completed').length;
  const failedTasks = snapshot.tasks.filter((t) => t.status === 'failed').length;
  const blockedTasks = snapshot.tasks.filter((t) => t.status === 'blocked').length;

  const totalTokensConsumed = snapshot.usage.reduce((sum, u) => sum + u.totalTokens, 0);
  const activeTokensInFlight = snapshot.agents
    .filter((a) => activeStatuses.has(a.status) && !a.paused)
    .reduce((sum, a) => sum + a.inputTokens + a.outputTokens, 0);

  const connectedProviders = new Set(
    snapshot.credentials
      .filter((c) => c.enabled && c.status === 'connected')
      .map((c) => c.provider),
  ).size;

  const enabledModels = snapshot.models.filter((m) => m.enabled).length;
  const totalRequests = snapshot.usage.length;
  const rateLimitEvents = snapshot.usage.filter((u) => u.status === 'rate-limited').length;
  const failedRequests = snapshot.usage.filter((u) => u.status === 'error').length;

  const hasErroredCred = snapshot.credentials.some((c) => c.enabled && c.status === 'error');
  const hasRateLimitedCred = snapshot.credentials.some((c) => c.enabled && c.status === 'rate-limited');

  let runtimeHealth: OverviewMetrics['runtimeHealth'] = 'unconfigured';
  if (snapshot.credentials.length > 0) {
    if (hasErroredCred && connectedProviders === 0) {
      runtimeHealth = 'attention';
    } else if (hasErroredCred || hasRateLimitedCred || blockedAgents > 0 || failedTasks > 0) {
      runtimeHealth = 'degraded';
    } else {
      runtimeHealth = 'nominal';
    }
  }

  return {
    activeAgents,
    idleAgents,
    blockedAgents,
    offlineAgents,
    queuedTasks,
    inProgressTasks,
    completedTasks,
    failedTasks,
    blockedTasks,
    totalTokensConsumed,
    activeTokensInFlight,
    connectedProviders,
    totalCredentials: snapshot.credentials.length,
    enabledModels,
    totalModels: snapshot.models.length,
    totalRequests,
    rateLimitEvents,
    failedRequests,
    runtimeHealth,
  };
}

export interface ActivityFilters {
  agentId?: string;
  provider?: ProviderKind | '';
  modelId?: string;
  taskId?: string;
  type?: ActivityEventType | '';
  search?: string;
}

export function filterActivityEvents(
  events: ActivityEvent[],
  filters: ActivityFilters,
): ActivityEvent[] {
  const query = (filters.search ?? '').trim().toLowerCase();
  return events.filter((event) => {
    if (filters.agentId && event.agentId !== filters.agentId) return false;
    if (filters.provider && event.provider !== filters.provider) return false;
    if (filters.modelId && event.modelId !== filters.modelId) return false;
    if (filters.taskId && event.taskId !== filters.taskId) return false;
    if (filters.type && event.type !== filters.type) return false;
    if (query) {
      const hay = `${event.summary} ${event.detail ?? ''} ${event.type} ${event.modelId ?? ''} ${event.provider ?? ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });
}

export interface AgentLogFilters {
  agentId?: string;
  taskId?: string;
  kind?: AgentLogKind | '';
  search?: string;
  order?: 'asc' | 'desc';
  limit?: number;
}

export function filterAgentLogs(
  logs: AgentLogEntry[],
  filters: AgentLogFilters,
): AgentLogEntry[] {
  const query = (filters.search ?? '').trim().toLowerCase();
  const filtered = logs.filter((entry) => {
    if (filters.agentId && entry.agentId !== filters.agentId) return false;
    if (filters.taskId && entry.taskId !== filters.taskId) return false;
    if (filters.kind && entry.kind !== filters.kind) return false;
    if (query) {
      const metaText = entry.metadata ? JSON.stringify(entry.metadata) : '';
      const hay = `${entry.summary} ${entry.content ?? ''} ${entry.kind} ${entry.agentId} ${entry.taskId ?? ''} ${metaText}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    const diff = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
    return filters.order === 'asc' ? diff : -diff;
  });

  if (typeof filters.limit === 'number' && filters.limit > 0) {
    return sorted.slice(0, filters.limit);
  }
  return sorted;
}

export function evaluateSpendingAlerts(
  usage: UsageRecord[],
  limits: SpendingLimits,
  now: Date = new Date(),
): {
  dailyUsdSpent: number;
  monthlyUsdSpent: number;
  dailyTokensSpent: number;
  unpricedRecords: number;
  alerts: string[];
} {
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  let dailyUsdSpent = 0;
  let monthlyUsdSpent = 0;
  let dailyTokensSpent = 0;
  let unpricedRecords = 0;

  for (const record of usage) {
    const ts = new Date(record.timestamp);
    if (record.costUsd === null) {
      unpricedRecords += 1;
    }
    if (ts >= monthStart && record.costUsd !== null) {
      monthlyUsdSpent += record.costUsd;
    }
    if (ts >= dayStart) {
      dailyTokensSpent += record.totalTokens;
      if (record.costUsd !== null) {
        dailyUsdSpent += record.costUsd;
      }
    }
  }

  const alerts: string[] = [];
  const threshold = Math.max(0, Math.min(100, limits.alertThresholdPercent)) / 100;

  if (limits.dailyUsd !== null && limits.dailyUsd > 0) {
    if (dailyUsdSpent >= limits.dailyUsd) {
      alerts.push(`Daily spend limit reached ($${dailyUsdSpent.toFixed(4)} / $${limits.dailyUsd.toFixed(2)}).`);
    } else if (dailyUsdSpent >= limits.dailyUsd * threshold) {
      alerts.push(`Daily spend reached ${Math.round((dailyUsdSpent / limits.dailyUsd) * 100)}% of limit.`);
    }
  }

  if (limits.monthlyUsd !== null && limits.monthlyUsd > 0) {
    if (monthlyUsdSpent >= limits.monthlyUsd) {
      alerts.push(`Monthly spend limit reached ($${monthlyUsdSpent.toFixed(4)} / $${limits.monthlyUsd.toFixed(2)}).`);
    } else if (monthlyUsdSpent >= limits.monthlyUsd * threshold) {
      alerts.push(`Monthly spend reached ${Math.round((monthlyUsdSpent / limits.monthlyUsd) * 100)}% of limit.`);
    }
  }

  if (limits.dailyTokens !== null && limits.dailyTokens > 0) {
    if (dailyTokensSpent >= limits.dailyTokens) {
      alerts.push(`Daily token limit reached (${dailyTokensSpent.toLocaleString()} / ${limits.dailyTokens.toLocaleString()}).`);
    } else if (dailyTokensSpent >= limits.dailyTokens * threshold) {
      alerts.push(`Daily tokens reached ${Math.round((dailyTokensSpent / limits.dailyTokens) * 100)}% of limit.`);
    }
  }

  return {
    dailyUsdSpent: Math.round(dailyUsdSpent * 1_000_000) / 1_000_000,
    monthlyUsdSpent: Math.round(monthlyUsdSpent * 1_000_000) / 1_000_000,
    dailyTokensSpent,
    unpricedRecords,
    alerts,
  };
}

export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return count.toLocaleString();
}

export function formatUsd(amount: number | null): string {
  if (amount === null) return 'Unpriced';
  if (amount === 0) return '$0.00';
  if (amount < 0.01) return `$${amount.toFixed(6)}`;
  return `$${amount.toFixed(4)}`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function formatTimestamp(iso: string | null, relative = false): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Invalid';
  if (relative) {
    const diffMs = Date.now() - date.getTime();
    if (diffMs < 60_000) return 'Just now';
    const diffMin = Math.floor(diffMs / 60_000);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    return `${diffDays}d ago`;
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatTimestampWithSeconds(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Invalid';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function buildUsageByBucket(usage: UsageRecord[], days = 14): {
  date: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
  requests: number;
}[] {
  const buckets = new Map<string, { inputTokens: number; outputTokens: number; cachedTokens: number; costUsd: number; requests: number }>();
  const now = new Date();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const key = d.toISOString().slice(0, 10);
    buckets.set(key, { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0, requests: 0 });
  }
  for (const row of usage) {
    const key = row.timestamp.slice(0, 10);
    const existing = buckets.get(key);
    if (existing) {
      existing.inputTokens += row.inputTokens;
      existing.outputTokens += row.outputTokens;
      existing.cachedTokens += row.cachedTokens;
      existing.costUsd += row.costUsd ?? 0;
      existing.requests += 1;
    }
  }
  return Array.from(buckets.entries()).map(([date, val]) => ({
    date,
    ...val,
    costUsd: Math.round(val.costUsd * 1_000_000) / 1_000_000,
  }));
}

const PAYSTACK_ALLOWED_DOMAINS = ['paystack.com', 'paystack.co', 'paystack.shop'];

export function validatePaystackUrl(rawUrl: string): { valid: true; normalized: string } | { valid: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Paystack URL is empty.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Paystack URL is not a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'Paystack URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Paystack URL must not contain credentials.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  const isPaystackHost = PAYSTACK_ALLOWED_DOMAINS.some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
  );
  if (!isPaystackHost) {
    return { valid: false, error: 'Paystack URL must point to a paystack.com, paystack.co, or paystack.shop domain.' };
  }
  return { valid: true, normalized: parsed.toString() };
}

export function toPaystackMinorUnits(amountMajor: number, currency: DonateCurrency): { valid: true; amountMinor: number } | { valid: false; error: string } {
  const meta = DONATE_CURRENCIES.find((c) => c.code === currency);
  if (!meta) {
    return { valid: false, error: 'Unsupported currency.' };
  }
  if (!Number.isFinite(amountMajor) || amountMajor <= 0) {
    return { valid: false, error: 'Enter a valid donation amount.' };
  }
  if (amountMajor < meta.minAmount) {
    return { valid: false, error: `Minimum donation for ${currency} is ${formatDonateAmount(meta.minAmount, currency)}.` };
  }
  if (amountMajor > 100_000_000) {
    return { valid: false, error: 'Donation amount exceeds the supported limit.' };
  }
  const amountMinor = Math.round(amountMajor * 100);
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    return { valid: false, error: 'Enter a valid donation amount.' };
  }
  return { valid: true, amountMinor };
}

export function formatDonateAmount(amount: number, currency: DonateCurrency): string {
  const meta = DONATE_CURRENCIES.find((c) => c.code === currency);
  const symbol = meta?.symbol ?? '';
  const hasDecimals = Math.abs(amount - Math.round(amount)) > 0.001;
  return `${symbol}${amount.toLocaleString(undefined, {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function normalizeSafetyPermissions(
  current: ProjectPermissionsSettings,
  patch: Partial<ProjectPermissionsSettings>,
): ProjectPermissionsSettings {
  const next: ProjectPermissionsSettings = { ...current, ...patch };
  if (patch.approvalMode !== undefined && patch.allowDestructiveWithoutApproval === undefined) {
    next.allowDestructiveWithoutApproval = patch.approvalMode === 'autonomous';
  } else if (patch.allowDestructiveWithoutApproval !== undefined && patch.approvalMode === undefined) {
    if (patch.allowDestructiveWithoutApproval) {
      next.approvalMode = 'autonomous';
    } else if (current.approvalMode === 'autonomous') {
      next.approvalMode = 'destructive-only';
    }
  } else if (patch.approvalMode !== undefined && patch.allowDestructiveWithoutApproval !== undefined) {
    if (patch.approvalMode === 'autonomous') {
      next.allowDestructiveWithoutApproval = true;
    } else if (patch.allowDestructiveWithoutApproval) {
      next.approvalMode = 'autonomous';
    }
  }
  return next;
}

export interface AgentActionSafetyResult {
  permitted: boolean;
  destructive: boolean;
  requiresApproval: boolean;
  actionType: AgentActionType;
  summary: string;
  target: string;
  reason: string;
  blockedReason: string | null;
}

export function classifyAgentActionSafety(
  action: {
    name: string;
    path?: string;
    command?: string;
    skill?: string;
    url?: string;
    query?: string;
  },
  permissions: ProjectPermissionsSettings,
): AgentActionSafetyResult {
  const name = action.name as AgentActionType;
  const requiresAlways = permissions.approvalMode === 'always';
  const autonomousDestructive =
    permissions.approvalMode === 'autonomous' || permissions.allowDestructiveWithoutApproval;

  switch (name) {
    case 'list_files':
    case 'read_file':
    case 'inspect_media':
    case 'web_search':
    case 'open_web':
    case 'watch_video':
    case 'list_skills':
    case 'read_skill':
    case 'read_skill_resource': {
      const target = action.path || action.skill || action.url || action.query || '.';
      const permitted = permissions.allowFileReads;
      return {
        permitted,
        destructive: false,
        requiresApproval: permitted && requiresAlways,
        actionType: name,
        summary: `${name.replace(/_/g, ' ')}: ${target}`,
        target,
        reason: requiresAlways
          ? 'Approval policy requires user confirmation before all workspace reads and actions.'
          : 'Read-only workspace inspection.',
        blockedReason: permitted ? null : 'Project file reads are disabled in Settings.',
      };
    }

    case 'create_file': {
      const target = action.path || 'unknown file';
      const permitted = permissions.allowFileWrites;
      return {
        permitted,
        destructive: true,
        requiresApproval: permitted && !autonomousDestructive,
        actionType: 'create_file',
        summary: `Create file: ${target}`,
        target,
        reason: 'Creating a new project file changes workspace state and must never overwrite an existing file.',
        blockedReason: permitted ? null : 'Project file writes are disabled in Settings.',
      };
    }

    case 'write_file': {
      const target = action.path || 'unknown file';
      const permitted = permissions.allowFileWrites;
      return {
        permitted,
        destructive: true,
        requiresApproval: permitted && !autonomousDestructive,
        actionType: 'write_file',
        summary: `Write file: ${target}`,
        target,
        reason: 'Writing or overwriting project files modifies workspace source state.',
        blockedReason: permitted ? null : 'Project file writes are disabled in Settings.',
      };
    }

    case 'install_dependencies': {
      const permitted = permissions.allowDependencyInstall;
      return {
        permitted,
        destructive: true,
        requiresApproval: permitted && !autonomousDestructive,
        actionType: 'install_dependencies',
        summary: 'Install project dependencies',
        target: 'package manifest',
        reason: 'Installing packages executes package manager scripts and mutates dependencies.',
        blockedReason: permitted ? null : 'Dependency installation is disabled in Settings.',
      };
    }

    case 'install_skill': {
      const target = action.url || 'repository';
      const permitted = permissions.allowDependencyInstall;
      return {
        permitted,
        destructive: true,
        requiresApproval: permitted && !autonomousDestructive,
        actionType: 'install_skill',
        summary: `Install skill from ${target}`,
        target,
        reason: 'Importing an external skill repository writes files into .agentic/skills.',
        blockedReason: permitted ? null : 'Skill installation is disabled in Settings.',
      };
    }

    case 'install_skill_dependencies': {
      const target = action.skill || 'skill';
      const permitted = permissions.allowDependencyInstall;
      return {
        permitted,
        destructive: true,
        requiresApproval: permitted && !autonomousDestructive,
        actionType: 'install_skill_dependencies',
        summary: `Install dependencies for skill "${target}"`,
        target,
        reason: 'Installing skill dependencies executes package manager installers locally.',
        blockedReason: permitted ? null : 'Skill dependency installation is disabled in Settings.',
      };
    }

    case 'run_skill_script': {
      const target = `${action.skill || 'skill'}:${action.path || 'script'}`;
      const permitted = permissions.allowCommandExecution;
      return {
        permitted,
        destructive: true,
        requiresApproval: permitted && !autonomousDestructive,
        actionType: 'run_skill_script',
        summary: `Execute skill script ${target}`,
        target,
        reason: 'Running skill scripts executes code inside the local environment.',
        blockedReason: permitted ? null : 'Skill script execution is disabled in Settings.',
      };
    }

    case 'run_command': {
      const cmd = action.command || '';
      const isGitRead = cmd === 'git-status' || cmd === 'git-diff';
      const isVersionRead = cmd === 'node-version' || cmd === 'npm-version';
      const isDepInstall = cmd === 'install-dependencies';
      const isBuildOrLint = cmd === 'project-build' || cmd === 'project-lint' || cmd === 'project-test';

      if (isGitRead) {
        const permitted = permissions.allowGitOperations;
        return {
          permitted,
          destructive: false,
          requiresApproval: permitted && requiresAlways,
          actionType: 'run_command',
          summary: `Run ${cmd}`,
          target: cmd,
          reason: requiresAlways
            ? 'Approval policy requires user confirmation before all commands.'
            : 'Read-only git status inspection.',
          blockedReason: permitted ? null : 'Permission allowGitOperations is disabled in Settings.',
        };
      }

      if (isVersionRead) {
        const permitted = permissions.allowCommandExecution;
        return {
          permitted,
          destructive: false,
          requiresApproval: permitted && requiresAlways,
          actionType: 'run_command',
          summary: `Run ${cmd}`,
          target: cmd,
          reason: requiresAlways
            ? 'Approval policy requires user confirmation before all commands.'
            : 'Read-only runtime version check.',
          blockedReason: permitted ? null : 'Permission allowCommandExecution is disabled in Settings.',
        };
      }

      if (isDepInstall) {
        const permitted = permissions.allowDependencyInstall;
        return {
          permitted,
          destructive: true,
          requiresApproval: permitted && !autonomousDestructive,
          actionType: 'run_command',
          summary: 'Run install-dependencies',
          target: cmd,
          reason: 'Installing project dependencies modifies lockfiles and node_modules.',
          blockedReason: permitted ? null : 'Permission allowDependencyInstall is disabled in Settings.',
        };
      }

      if (isBuildOrLint) {
        const permitted = permissions.allowCommandExecution;
        return {
          permitted,
          destructive: true,
          requiresApproval: permitted && !autonomousDestructive,
          actionType: 'run_command',
          summary: `Run ${cmd}`,
          target: cmd,
          reason: 'Running build, lint or test scripts executes workspace package scripts and may emit build artifacts.',
          blockedReason: permitted ? null : 'Permission allowCommandExecution is disabled in Settings.',
        };
      }

      return {
        permitted: false,
        destructive: true,
        requiresApproval: false,
        actionType: 'run_command',
        summary: `Run unapproved command ${cmd}`,
        target: cmd,
        reason: 'Command is outside the approved command catalogue.',
        blockedReason: 'Command is not in the approved command catalogue.',
      };
    }

    default:
      return {
        permitted: false,
        destructive: true,
        requiresApproval: false,
        actionType: 'run_command',
        summary: `Unknown tool ${action.name}`,
        target: action.name,
        reason: 'Unknown tool request.',
        blockedReason: 'Unknown tool.',
      };
  }
}

