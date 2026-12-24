import { ALL_AGENT_ROLES } from '../src/shared/types.ts';
import type { AgentInstance, AgentRole, ModelAssignedRole, ModelCapability, ModelRecord } from '../src/shared/types.ts';

export type ModelTaskType = 'chat' | 'transcription' | 'audio-generation' | 'classification' | 'embedding';
export type ProviderFailureKind = 'rate-limited' | 'authentication' | 'model-incompatible' | 'request-invalid' | 'transient' | 'unknown';

export function classifyModelTaskType(modelId: string): ModelTaskType {
  const id = modelId.toLowerCase();
  if (/whisper|transcrib|speech-to-text|\basr\b/.test(id)) return 'transcription';
  // Speech and audio families. Chat models that merely accept audio input are not listed.
  if (/orpheus|text-to-speech|audio-generation|speech|(?<![a-z])(tts|voice)(?![a-z])|gpt-audio|native-audio|realtime|kokoro|eleven|playai|xtts|parler|(?<![a-z])(bark|sonic|lyria|musicgen|aura)(?![a-z])/.test(id)) return 'audio-generation';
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
  if (inputModalities.includes('image') || /^gemini-(?:1\.[5-9]|[2-9]\.)/i.test(modelId)) caps.add('vision');
  if (inputModalities.includes('audio')) caps.add('audio-input');
  if (inputModalities.includes('text')) caps.add('general-text');
  return [...caps];
}


const SPECIALIST_CAPABILITIES: ModelCapability[] = ['audio-input', 'audio-output', 'transcription', 'classification', 'embeddings'];
const AGENT_CAPABILITIES: ModelCapability[] = ['coding', 'reasoning', 'tool-calling'];

export function isModelEligibleForRole(model: Pick<ModelRecord, 'modelId' | 'capabilities' | 'capabilitiesSource'>, _role: AgentRole): boolean {
  if (classifyModelTaskType(model.modelId) !== 'chat') return false;
  // A declared speech/classification/embedding model is excluded whatever it is called.
  if (model.capabilities.some((item) => SPECIALIST_CAPABILITIES.includes(item)) &&
      !model.capabilities.some((item) => AGENT_CAPABILITIES.includes(item))) return false;
  // Model-family classification is authoritative for known non-chat endpoints. Metadata gaps
  // must not exclude valid chat models from older/custom provider catalogs.
  return true;
}

export function allocateNextModelRole(
  models: Pick<ModelRecord, 'modelId' | 'capabilities' | 'capabilitiesSource' | 'assignedRole'>[],
  candidate: Pick<ModelRecord, 'modelId' | 'capabilities' | 'capabilitiesSource'> & { preferredRoles?: AgentRole[] },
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
  const automatic: ModelRecord[] = [];

  for (const model of models) {
    if (!isModelEligibleForRole(model, 'developer')) {
      model.assignedRole = null;
      model.roleAssignmentSource = 'automatic';
      model.preferredRoles = [];
      continue;
    }
    // Before roleAssignmentSource existed, persisted assignments could be either
    // user-selected or automatically allocated. Preserve any eligible legacy
    // assignment rather than guessing and overwriting a user's configuration.
    if (model.roleAssignmentSource === 'manual' || (model.roleAssignmentSource === undefined && model.assignedRole !== null)) {
      model.roleAssignmentSource = 'manual';
      if (model.assignedRole && model.assignedRole !== 'helper') {
        if (!occupied.has(model.assignedRole)) occupied.add(model.assignedRole);
        else model.assignedRole = null;
      }
      continue;
    }
    model.roleAssignmentSource = 'automatic';
    model.assignedRole = null;
    automatic.push(model);
  }

  // Globally match the strongest available model/role pair first. This avoids
  // assigning a generic model to Developer before a coding-capable model arrives.
  const availableRoles = ALL_AGENT_ROLES.filter((role) => !occupied.has(role.id));
  const remaining = [...automatic];
  while (availableRoles.length > 0 && remaining.length > 0) {
    let bestModelIndex = 0;
    let bestRoleIndex = 0;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let modelIndex = 0; modelIndex < remaining.length; modelIndex += 1) {
      for (let roleIndex = 0; roleIndex < availableRoles.length; roleIndex += 1) {
        const score = roleCapabilityScore(remaining[modelIndex], availableRoles[roleIndex].id);
        if (score < bestScore) {
          bestScore = score;
          bestModelIndex = modelIndex;
          bestRoleIndex = roleIndex;
        }
      }
    }
    const [model] = remaining.splice(bestModelIndex, 1);
    const [role] = availableRoles.splice(bestRoleIndex, 1);
    model.assignedRole = role.id;
  }
  for (const model of remaining) model.assignedRole = 'helper';
}

export function roleCapabilityScore(model: Pick<ModelRecord, 'capabilities'> & { preferredRoles?: AgentRole[] }, role: AgentRole): number {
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
  const capabilityScore = index < 0 ? preference[role].length : index;
  return capabilityScore - (model.preferredRoles?.includes(role) ? 10 : 0);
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
  // Too big for this model: waiting will not help, so move to a different one.
  if (statusCode === 413 || /request too large|context.{0,3}length|reduce max_tokens|reduce the length/i.test(String(error))) return { kind: 'request-invalid', retryable: false, modelScoped: true, cooldownMs: 0 };
  // Providers such as Groq limit each model separately, so only that model should rest.
  if (rateLimited || statusCode === 429) return { kind: 'rate-limited', retryable: true, modelScoped: /for model /i.test(String(error)), cooldownMs: getRateLimitCooldownMs(error) };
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

export function ineligibleModelMessage(model: Pick<ModelRecord, 'displayName'>, role: AgentRole): string {
  return model.displayName + ' is a speech, classification or embedding model and cannot be given the ' + role + ' role.';
}

/** Remove models that cannot hold a role from any agent still pointing at them. */
export function detachIneligibleAgents(agents: AgentInstance[], models: ModelRecord[]): void {
  for (const agent of agents) {
    const model = models.find((item) => item.id === agent.assignedModelId);
    if (model && !isModelEligibleForRole(model, agent.role)) {
      agent.assignedModelId = null;
      agent.assignedCredentialId = null;
    }
  }
}
