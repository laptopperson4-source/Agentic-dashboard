import type { Terminal } from '@xterm/xterm';
import type { AgentRole, ModelCapability } from '../../shared/types.ts';
import { isModelEligibleForRole } from '../../shared/model-role-eligibility.ts';

export type AgentActivitySnapshot = {
  pendingApprovals?: Array<{ id: string; summary: string; target?: string; reason?: string; agentName?: string; status: string }>;
  agents?: Array<{ id: string; name: string; role?: AgentRole; status: string; assignedModelId?: string | null; inputTokens?: number; outputTokens?: number; executionDurationMs?: number; startedAt?: string; lastActivityAt?: string; lastAction?: string; currentTaskId?: string | null; taskHistory?: Array<{ taskId: string; title: string; startedAt: string; endedAt?: string | null; status: string }> }>;
  models?: Array<{ id: string; displayName: string; modelId: string; provider: string; enabled: boolean; available: boolean; capabilities: ModelCapability[] }>;
  tasks?: Array<{ id: string; title: string; status: string; assignedAgentId?: string | null; createdAt?: string; updatedAt?: string; dispatchReason?: string | null; attemptCount?: number; maxAttempts?: number; lastError?: string | null }>;
  agentLogs?: Array<{ id: string; agentId: string; taskId?: string | null; kind: string; summary: string; content?: string | null; metadata?: Record<string, string | number | boolean | null> | null }>;
  agentMessages?: Array<{ id: string; objectiveId?: string | null; taskId?: string | null; fromAgentId: string; toAgentId?: string | null; kind: string; content: string; createdAt: string }>;
  activity?: Array<{ id: string; type: string; summary: string; detail?: string | null }>;
};

type FoxAgentAssignment = Pick<NonNullable<AgentActivitySnapshot['agents']>[number], 'id' | 'name' | 'role' | 'assignedModelId'>;
type FoxModelAssignment = NonNullable<AgentActivitySnapshot['models']>[number];

/** Only flag enabled, available assignments that the runtime would reject for the agent's role. */
export function findFoxIncompatibleAssignments<T extends FoxAgentAssignment>(
  agents: readonly T[],
  models: readonly FoxModelAssignment[],
): T[] {
  return agents.filter((agent) => {
    if (!agent.assignedModelId) return false;
    const model = models.find((item) => item.id === agent.assignedModelId);
    if (!model || !model.enabled || !model.available) return false;
    return !isModelEligibleForRole(model, agent.role ?? 'developer');
  });
}
