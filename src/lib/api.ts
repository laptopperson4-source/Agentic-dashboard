import type {
  AgentInstance,
  AgentLogEntry,
  AgentLogKind,
  AgentRole,
  ModelAssignedRole,
  AgentStatus,
  AppSettings,
  DashboardSnapshot,
  DonateConfig,
  DonateCurrency,
  ModelCapability,
  ModelRecord,
  ObjectiveRecord,
  PricingVersion,
  ProjectPermissionsSettings,
  ProviderCredential,
  ProviderKind,
  RuntimeSettings,
  TaskRecord,
  TaskStatus,
} from '../shared/types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!res.ok) {
    const errMsg =
      payload && typeof payload === 'object' && 'error' in payload && typeof (payload as { error: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Request failed with HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return payload as T;
}

export const api = {
  getState: () => requestJson<DashboardSnapshot>('/api/state'),

  completeOnboarding: (runtime: RuntimeSettings) =>
    requestJson<DashboardSnapshot>('/api/onboarding/complete', {
      method: 'POST',
      body: JSON.stringify({ runtime }),
    }),

  resetOnboarding: () =>
    requestJson<DashboardSnapshot>('/api/onboarding/reset', {
      method: 'POST',
    }),

  createCredential: (payload: {
    provider: ProviderKind;
    name: string;
    apiKey: string;
    baseUrl?: string;
    priority?: number;
    enabled?: boolean;
    verifyNow?: boolean;
  }) =>
    requestJson<{
      credential: ProviderCredential;
      verification: { ok: boolean; error: string | null; modelsAdded: number; latencyMs: number } | null;
      snapshot: DashboardSnapshot;
    }>('/api/credentials', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateCredential: (
    id: string,
    payload: {
      name?: string;
      enabled?: boolean;
      priority?: number;
      baseUrl?: string;
      apiKey?: string;
    },
  ) =>
    requestJson<{ credential: ProviderCredential; snapshot: DashboardSnapshot }>(
      `/api/credentials/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),

  verifyCredential: (id: string) =>
    requestJson<{
      ok: boolean;
      error: string | null;
      latencyMs: number;
      modelsReturned: number;
      modelsAdded: number;
      snapshot: DashboardSnapshot;
    }>(`/api/credentials/${encodeURIComponent(id)}/verify`, {
      method: 'POST',
    }),

  deleteCredential: (id: string) =>
    requestJson<{ snapshot: DashboardSnapshot }>(`/api/credentials/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  createModel: (payload: {
    modelId: string;
    displayName?: string;
    provider: ProviderKind;
    credentialId: string;
    capabilities?: ModelCapability[];
    contextWindow?: number | null;
    preferredRoles?: AgentRole[];
    priority?: number;
    fallbackModelId?: string | null;
    enabled?: boolean;
  }) =>
    requestJson<{ model: ModelRecord; snapshot: DashboardSnapshot }>('/api/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateModel: (
    id: string,
    payload: {
      displayName?: string;
      enabled?: boolean;
      capabilities?: ModelCapability[];
      preferredRoles?: AgentRole[];
      assignedRole?: ModelAssignedRole | null;
      priority?: number;
      fallbackModelId?: string | null;
      contextWindow?: number | null;
    },
  ) =>
    requestJson<{ model: ModelRecord; snapshot: DashboardSnapshot }>(
      `/api/models/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),

  deleteModel: (id: string) =>
    requestJson<{ snapshot: DashboardSnapshot }>(`/api/models/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  createAgent: (payload: {
    name: string;
    role: AgentRole;
    assignedModelId?: string | null;
    status?: AgentStatus;
    initialAction?: string;
  }) =>
    requestJson<{ agent: AgentInstance; snapshot: DashboardSnapshot }>('/api/agents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAgent: (
    id: string,
    payload: {
      name?: string;
      role?: AgentRole;
      assignedModelId?: string | null;
      status?: AgentStatus;
      paused?: boolean;
      lastAction?: string;
    },
  ) =>
    requestJson<{ agent: AgentInstance; snapshot: DashboardSnapshot }>(
      `/api/agents/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),

  deleteAgent: (id: string) =>
    requestJson<{ snapshot: DashboardSnapshot }>(`/api/agents/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  createObjective: (payload: {
    title: string;
    description?: string;
    decomposeWithModelId?: string | null;
    manualTasks?: Array<{ title: string; description?: string; requiredRole?: AgentRole | null }>;
  }) =>
    requestJson<{
      objective: ObjectiveRecord;
      tasks: TaskRecord[];
      decompositionError: string | null;
      snapshot: DashboardSnapshot;
    }>('/api/objectives', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createTask: (payload: {
    title: string;
    description?: string;
    objectiveId?: string | null;
    assignedAgentId?: string | null;
    dependsOnTaskIds?: string[];
    requiredRole?: AgentRole | null;
    status?: TaskStatus;
  }) =>
    requestJson<{ task: TaskRecord; snapshot: DashboardSnapshot }>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTask: (
    id: string,
    payload: {
      title?: string;
      description?: string;
      status?: TaskStatus;
      assignedAgentId?: string | null;
      dependsOnTaskIds?: string[];
      requiredRole?: AgentRole | null;
      lastError?: string | null;
    },
  ) =>
    requestJson<{ task: TaskRecord; snapshot: DashboardSnapshot }>(
      `/api/tasks/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),

  deleteTask: (id: string) =>
    requestJson<{ snapshot: DashboardSnapshot }>(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  upsertPricing: (payload: {
    provider: ProviderKind;
    modelId: string;
    inputPerMillionUsd: number;
    outputPerMillionUsd: number;
    cachedInputPerMillionUsd?: number | null;
    sourceNote: string;
  }) =>
    requestJson<{ pricing: PricingVersion; snapshot: DashboardSnapshot }>('/api/pricing', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSettings: (
    payload: Partial<Omit<AppSettings, 'projectPermissions'>> & {
      projectPermissions?: Partial<ProjectPermissionsSettings>;
    },
  ) =>
    requestJson<{ settings: AppSettings; snapshot: DashboardSnapshot }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  approveAction: (id: string) =>
    requestJson<{ approved: string; snapshot: DashboardSnapshot }>(
      `/api/approvals/${encodeURIComponent(id)}/approve`,
      { method: 'POST' },
    ),

  denyAction: (id: string) =>
    requestJson<{ denied: string; snapshot: DashboardSnapshot }>(
      `/api/approvals/${encodeURIComponent(id)}/deny`,
      { method: 'POST' },
    ),

  clearActivity: () =>
    requestJson<{ snapshot: DashboardSnapshot }>('/api/activity/clear', {
      method: 'POST',
    }),

  appendAgentLog: (
    agentId: string,
    payload: {
      kind: AgentLogKind;
      summary: string;
      content?: string | null;
      taskId?: string | null;
      metadata?: Record<string, string | number | boolean | null> | null;
    },
  ) =>
    requestJson<{ entry: AgentLogEntry; snapshot: DashboardSnapshot }>(
      `/api/agents/${encodeURIComponent(agentId)}/logs`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  clearAgentLogs: (agentId: string) =>
    requestJson<{ snapshot: DashboardSnapshot }>(
      `/api/agents/${encodeURIComponent(agentId)}/logs`,
      { method: 'DELETE' },
    ),

  clearAllAgentLogs: () =>
    requestJson<{ snapshot: DashboardSnapshot }>('/api/agent-logs/clear', {
      method: 'POST',
    }),

  getDonateConfig: () => requestJson<DonateConfig>('/api/donate/config'),

  initPaystackDonation: (payload: { amount: number; currency: DonateCurrency; email: string }) =>
    requestJson<{ authorizationUrl: string; reference: string; amount: number; currency: DonateCurrency }>('/api/donate/paystack/initialize', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyPaystackDonation: (reference: string) =>
    requestJson<{
      verified: boolean;
      status: string;
      reference?: string;
      amount?: number;
      currency?: DonateCurrency;
      paidAt?: string | null;
      channel?: string | null;
    }>(`/api/donate/paystack/verify?reference=${encodeURIComponent(reference)}`),
};

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting';

export function subscribeEvents(handlers: {
  onSnapshot: (snapshot: DashboardSnapshot) => void;
  onConnectionChange: (state: ConnectionState) => void;
}): () => void {
  let closed = false;
  let source: EventSource | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  const connect = () => {
    if (closed) return;
    handlers.onConnectionChange(attempt === 0 ? 'connecting' : 'reconnecting');
    source = new EventSource('/api/events');

    const handlePayload = (event: MessageEvent) => {
      try {
        const snapshot = JSON.parse(event.data) as DashboardSnapshot;
        handlers.onSnapshot(snapshot);
      } catch {
        // Ignore malformed event payloads
      }
    };

    source.addEventListener('init', (event) => {
      attempt = 0;
      handlers.onConnectionChange('connected');
      handlePayload(event as MessageEvent);
    });

    source.addEventListener('state:updated', (event) => {
      handlers.onConnectionChange('connected');
      handlePayload(event as MessageEvent);
    });

    source.addEventListener('heartbeat', () => {
      handlers.onConnectionChange('connected');
    });

    source.onerror = () => {
      if (closed) return;
      source?.close();
      source = null;
      handlers.onConnectionChange('reconnecting');
      attempt += 1;
      const delay = Math.min(8000, 1000 * attempt);
      retryTimer = setTimeout(connect, delay);
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    source?.close();
  };
}
