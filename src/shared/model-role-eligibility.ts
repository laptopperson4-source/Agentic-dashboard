import type { ModelAssignedRole, ModelCapability, ModelRecord } from './types';

export type RoleEligibleModel = Pick<ModelRecord, 'modelId' | 'capabilities'>;

const SPECIALIST_CAPABILITIES: ModelCapability[] = ['audio-input', 'audio-output', 'transcription', 'classification', 'embeddings'];
const AGENT_CAPABILITIES: ModelCapability[] = ['coding', 'reasoning', 'tool-calling'];

export function getModelRoleIncompatibility(model: RoleEligibleModel, _role: ModelAssignedRole): string | null {
  const id = model.modelId.toLowerCase();
  if (/whisper|transcrib|speech-to-text|\basr\b/.test(id)) return 'This is a speech-transcription model, not a conversational agent model.';
  if (/orpheus|text-to-speech|audio-generation|speech|(?<![a-z])(tts|voice)(?![a-z])|gpt-audio|native-audio|realtime|kokoro|eleven|playai|xtts|parler|(?<![a-z])(bark|sonic|lyria|musicgen|aura)(?![a-z])/.test(id)) return 'This is a speech-generation model, not a conversational agent model.';
  if (/prompt-guard|classifier|classification/.test(id)) return 'This is a classification model, not a conversational agent model.';
  if (/embed|embedding|rerank/.test(id)) return 'This is an embedding or reranking model, not a conversational agent model.';

  const capabilities = new Set<ModelCapability>(model.capabilities);
  const specialistOnly = SPECIALIST_CAPABILITIES.some((capability) => capabilities.has(capability)) &&
    !AGENT_CAPABILITIES.some((capability) => capabilities.has(capability));
  if (specialistOnly) return 'This model only declares specialist audio, classification or embedding capabilities.';
  return null;
}

export function isModelEligibleForRole(model: RoleEligibleModel, role: ModelAssignedRole): boolean {
  return getModelRoleIncompatibility(model, role) === null;
}
