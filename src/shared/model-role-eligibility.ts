import type { AgentRole, ModelAssignedRole, ModelCapability, ModelRecord } from './types';

export type RoleEligibleModel = Pick<ModelRecord, 'modelId' | 'capabilities'>;

export function getModelRoleIncompatibility(model: RoleEligibleModel, _role: ModelAssignedRole): string | null {
  const id = model.modelId.toLowerCase();
  if (/whisper|transcrib|speech-to-text|\basr\b/.test(id)) return 'This is a speech-transcription model, not a conversational agent model.';
  if (/orpheus|\btts\b|text-to-speech|audio-generation/.test(id)) return 'This is a speech-generation model, not a conversational agent model.';
  if (/prompt-guard|classifier|classification/.test(id)) return 'This is a classification model, not a conversational agent model.';
  if (/embed|embedding|rerank/.test(id)) return 'This is an embedding or reranking model, not a conversational agent model.';

  const capabilities = new Set<ModelCapability>(model.capabilities);
  const nonChatOnly = ['audio-input', 'transcription', 'audio-output', 'classification', 'embeddings'].some((capability) => capabilities.has(capability as ModelCapability));
  if (nonChatOnly && !capabilities.has('general-text')) {
    return 'This model does not declare general-text chat capability.';
  }
  return null;
}

export function isModelEligibleForRole(model: RoleEligibleModel, role: ModelAssignedRole): boolean {
  return getModelRoleIncompatibility(model, role) === null;
}
