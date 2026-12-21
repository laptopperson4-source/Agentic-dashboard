import type { AgentRole, ModelCapability, ModelRecord } from '../src/shared/types.ts';

export type ModelTaskType = 'chat' | 'transcription' | 'audio-generation' | 'classification' | 'embedding';
export type ProviderFailureKind = 'rate-limited' | 'authentication' | 'model-incompatible' | 'request-invalid' | 'transient' | 'unknown';

export function classifyModelTaskType(modelId: string): ModelTaskType {
  const id = modelId.toLowerCase();
  if (/whisper|transcrib|speech-to-text|\\basr\\b/.test(id)) return 'transcription';
  if (/orpheus|\\btts\\b|text-to-speech|audio-generation/.test(id)) return 'audio-generation';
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
  // Older/custom providers often omit capability metadata. Keep unknown chat models eligible,
  // but never route known transcription, TTS, classifier, or embedding endpoints as agents.
  return model.capabilities.includes('general-text') || model.capabilitiesSource === 'unknown' || model.capabilities.length === 0;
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

export function classifyProviderFailure(statusCode: number | null, error: string | null, rateLimited = false): {
  kind: ProviderFailureKind; retryable: boolean; modelScoped: boolean; cooldownMs: number;
} {
  const message = (error ?? '').toLowerCase();
  if (rateLimited || statusCode === 429) return { kind: 'rate-limited', retryable: true, modelScoped: true, cooldownMs: 15_000 };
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
