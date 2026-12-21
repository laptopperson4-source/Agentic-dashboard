import { ALL_AGENT_ROLES } from '../src/shared/types.ts';
import type { AgentRole, ModelAssignedRole, ModelCapability, ModelRecord } from '../src/shared/types.ts';

export type ModelTaskType = 'chat' | 'transcription' | 'audio-generation' | 'classification' | 'embedding';
export type ProviderFailureKind = 'rate-limited' | 'authentication' | 'model-incompatible' | 'request-invalid' | 'transient' | 'unknown';

export function classifyModelTaskType(modelId: string): ModelTaskType {
  const id = modelId.toLowerCase();
  if (/whisper|transcrib|speech-to-text|\basr\b/.test(id)) return 'transcription';
  if (/orpheus|\btts\b|text-to-speech|audio-generation/.test(id)) return 'audio-generation';
  if (/prompt-guard|classifier|classification/.test(id)) return 'classification';
  if (/embed|embedding|rerank/.test(id)) return 'embedding';
  return 'chat';
}

export function inferModelCapabilities(modelId: string, reported: ModelCapability[] = [], inputModalities: string[] = []): ModelCapability[] {
  const caps = new Set<ModelCapability>(reported);
  const type = classifyModelTaskType(modelId);
  if (type === 'chat') caps.add('general-text');
  if (type === 'transcription') caps.add('transcription');
  if (type === 'audio-generation') caps.add('audio-output');
  if (type === 'classification') caps.add('classification');
  if (type === 'embedding') caps.add('embeddings');
  if (inputModalities.includes('image')) caps.add('vision');
  if (inputModalities.includes('audio')) caps.add('audio-input');
  if (inputModalities.includes('text')) caps.add('general-text');
  return [...caps];
}

export function isModelEligibleForRole(model: Pick<ModelRecord, 'modelId' | 'capabilities' | 'capabilitiesSource'>, _role: AgentRole): boolean {
  if (classifyModelTaskType(model.modelId) !== 'chat') return false;
  // Model-family classification is authoritative for known non-chat endpoints. Metadata gaps
  // must not exclude valid chat models from older/custom provider catalogs.
  return true;
}

export function allocateNextModelRole(
  models: Pick<ModelRecord, 'modelId' | 'capabilities' | 'capabilitiesSource' | 'assignedRole'>[],
  candidate: Pick<ModelRecord, 'modelId' | 'capabilities' | 'capabilitiesSource'>,
): ModelAssignedRole | null {
  if (!isModelEligibleForRole(candidate, 'developer')) return null;
  const occupied = new Set(models
    .filter((model) => isModelEligibleForRole(model, 'developer'))
    .map((model) => model.assignedRole)
    .filter((role): role is AgentRole => Boolean(role) && role !== 'helper'));
  const available = ALL_AGENT_ROLES.filter((role) => !occupied.has(role.id));
  available.sort((a, b) => roleCapabilityScore(candidate, a.id) - roleCapabilityScore(candidate, b.id));
  return available[0]?.id ?? 'helper';
}

export function normalizeModelRoleAssignments(models: ModelRecord[]): void {
  const occupied = new Set<AgentRole>();
  for (const model of models) {
    if (!isModelEligibleForRole(model, 'developer')) {
      model.assignedRole = null;
      continue;
    }
    if (model.assignedRole === 'helper') continue;
    if (model.assignedRole && ALL_AGENT_ROLES.some((role) => role.id === model.assignedRole) && !occupied.has(model.assignedRole)) {
      occupied.add(model.assignedRole);
      continue;
    }
    model.assignedRole = allocateNextModelRole(models.filter((candidate) => candidate.id !== model.id), model);
    if (model.assignedRole && model.assignedRole !== 'helper') occupied.add(model.assignedRole);
  }
}

export function roleCapabilityScore(model: Pick<ModelRecord, 'capabilities'>, role: AgentRole): number {
  const caps = new Set(model.capabilities);
  const preference: Record<AgentRole, ModelCapability[]> = {
    architect: ['reasoning', 'coding', 'general-text'],
    researcher: ['reasoning', 'general-text'],
    developer: ['coding', 'reasoning', 'general-text'],
    reviewer: ['reasoning', 'coding', 'general-text'],
    tester: ['coding', 'reasoning', 'general-text'],
    debugger: ['coding', 'reasoning', 'general-text'],
    coordinator: ['tool-calling', 'reasoning', 'general-text'],
  };
  const index = preference[role].findIndex((capability) => caps.has(capability));
  return index < 0 ? preference[role].length : index;
}

function getRateLimitCooldownMs(error: string | null): number {
  const message = error ?? '';
  const retryHints = [
    /please try again in\s+([\d.]+)\s*(?:seconds?|secs?|s)\b/i,
    /retry(?:\s+after|\s+in)\s+([\d.]+)\s*(?:seconds?|secs?|s)\b/i,
    /retry-after\s*[:=]\s*([\d.]+)/i,
  ];
  for (const pattern of retryHints) {
    const match = message.match(pattern);
    const seconds = match ? Number(match[1]) : Number.NaN;
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(15 * 60_000, Math.max(20_000, Math.ceil(seconds * 1000) + 2_000));
    }
  }
  return 20_000;
}

export function classifyProviderFailure(statusCode: number | null, error: string | null, rateLimited = false): {
  kind: ProviderFailureKind; retryable: boolean; modelScoped: boolean; cooldownMs: number;
} {
  const message = (error ?? '').toLowerCase();
  if (rateLimited || statusCode === 429) return { kind: 'rate-limited', retryable: true, modelScoped: false, cooldownMs: getRateLimitCooldownMs(error) };
  if (statusCode === 401 || statusCode === 403 || /invalid api key|unauthorized|authentication failed/.test(message)) {
    return { kind: 'authentication', retryable: false, modelScoped: false, cooldownMs: 60_000 };
  }
  if (/model_terms_required|terms.*required|tool_use_failed|output_parse_failed|does not support|not supported|no chat completions|requires (a )?single user message|model.*not found|unknown model|unsupported model|not a chat model/.test(message) || statusCode === 404) {
    return { kind: 'model-incompatible', retryable: false, modelScoped: true, cooldownMs: 0 };
  }
  if (statusCode === 400 || statusCode === 422) return { kind: 'request-invalid', retryable: false, modelScoped: true, cooldownMs: 0 };
  if (statusCode === 408 || statusCode === 425 || (statusCode !== null && statusCode >= 500) || /timeout|timed out|network|fetch failed|econnreset|socket/.test(message)) {
    return { kind: 'transient', retryable: true, modelScoped: true, cooldownMs: 3_000 };
  }
  return { kind: 'unknown', retryable: true, modelScoped: true, cooldownMs: 5_000 };
}
