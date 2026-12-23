import type { Terminal } from '@xterm/xterm';

export type AgentActivitySnapshot = {
  pendingApprovals?: Array<{ id: string; summary: string; target?: string; reason?: string; agentName?: string; status: string }>;
  agents?: Array<{ id: string; name: string; role?: string; status: string; assignedModelId?: string | null; inputTokens?: number; outputTokens?: number; executionDurationMs?: number; startedAt?: string; lastActivityAt?: string; lastAction?: string; currentTaskId?: string | null; taskHistory?: Array<{ taskId: string; title: string; startedAt: string; endedAt?: string | null; status: string }> }>;
  models?: Array<{ id: string; displayName: string; modelId: string; provider: string }>;
  tasks?: Array<{ id: string; title: string; status: string; assignedAgentId?: string | null; createdAt?: string; updatedAt?: string; dispatchReason?: string | null; attemptCount?: number; maxAttempts?: number; lastError?: string | null }>;
  agentLogs?: Array<{ id: string; agentId: string; taskId?: string | null; kind: string; summary: string; content?: string | null; metadata?: Record<string, string | number | boolean | null> | null }>;
  agentMessages?: Array<{ id: string; objectiveId?: string | null; fromAgentId: string; kind: string; content: string }>;
  activity?: Array<{ id: string; type: string; summary: string; detail?: string | null }>;
};
