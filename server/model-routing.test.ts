import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateNextModelRole, classifyModelTaskType, classifyProviderFailure, inferModelCapabilities, isModelEligibleForRole, normalizeModelRoleAssignments, roleCapabilityScore } from './model-routing.ts';
import type { ModelRecord } from '../src/shared/types.ts';

const model = (modelId: string, capabilities: ModelRecord['capabilities'] = [], capabilitiesSource: ModelRecord['capabilitiesSource'] = 'unknown'): Pick<ModelRecord, 'modelId' | 'capabilities' | 'capabilitiesSource'> => ({ modelId, capabilities, capabilitiesSource });

test('model classification separates chat, transcription, speech generation, classification and embeddings', () => {
  assert.equal(classifyModelTaskType('openai/gpt-oss-120b'), 'chat');
  assert.equal(classifyModelTaskType('whisper-large-v3'), 'transcription');
  assert.equal(classifyModelTaskType('canopylabs/orpheus-v1-english'), 'audio-generation');
  assert.equal(classifyModelTaskType('meta-llama/prompt-guard-2-86m'), 'classification');
  assert.equal(classifyModelTaskType('text-embedding-3-large'), 'embedding');
});

test('capability inference adds task type and preserves provider-reported modalities', () => {
  assert.deepEqual(inferModelCapabilities('whisper-large-v3'), ['transcription']);
  assert.ok(inferModelCapabilities('gpt-4-vision', ['reasoning'], ['image', 'text']).includes('vision'));
  assert.ok(inferModelCapabilities('gpt-oss-120b', ['tool-calling']).includes('general-text'));
});

test('role-aware eligibility excludes non-chat endpoints but retains unknown chat models', () => {
  assert.equal(isModelEligibleForRole(model('whisper-large-v3'), 'developer'), false);
  assert.equal(isModelEligibleForRole(model('meta-llama/prompt-guard-2-86m'), 'coordinator'), false);
  assert.equal(isModelEligibleForRole(model('openai/gpt-oss-20b'), 'developer'), true);
  assert.equal(isModelEligibleForRole(model('custom-chat', ['general-text'], 'provider-reported'), 'researcher'), true);
});

test('role capability scoring prefers coding models for developers and tool-aware models for coordinators', () => {
  assert.ok(roleCapabilityScore({ capabilities: ['coding'] }, 'developer') < roleCapabilityScore({ capabilities: ['general-text'] }, 'developer'));
  assert.ok(roleCapabilityScore({ capabilities: ['tool-calling'] }, 'coordinator') < roleCapabilityScore({ capabilities: ['general-text'] }, 'coordinator'));
});

test('provider failures are classified into credential, model, rate-limit and transient scopes', () => {
  assert.deepEqual(classifyProviderFailure(429, 'rate limit'), { kind: 'rate-limited', retryable: true, modelScoped: false, cooldownMs: 20_000 });
  assert.deepEqual(classifyProviderFailure(429, 'Please try again in 25.5s.'), { kind: 'rate-limited', retryable: true, modelScoped: false, cooldownMs: 27_500 });
  assert.deepEqual(classifyProviderFailure(429, 'retry-after: 40'), { kind: 'rate-limited', retryable: true, modelScoped: false, cooldownMs: 42_000 });
  assert.equal(classifyProviderFailure(401, 'unauthorized').kind, 'authentication');
  assert.equal(classifyProviderFailure(400, 'model_terms_required').kind, 'model-incompatible');
  assert.equal(classifyProviderFailure(400, 'invalid JSON schema').kind, 'request-invalid');
  assert.equal(classifyProviderFailure(503, 'upstream unavailable').kind, 'transient');
});


test('role allocation skips non-chat models and fills core roles only with eligible chat models', () => {
  const models = [
    { ...model('whisper-large-v3'), assignedRole: 'developer' as const },
    { ...model('canopylabs/orpheus-v1-english'), assignedRole: 'architect' as const },
  ];
  assert.equal(allocateNextModelRole(models, model('openai/gpt-oss-20b')), 'researcher');
  assert.equal(allocateNextModelRole([], model('coding-model', ['coding'])), 'developer');
  assert.equal(allocateNextModelRole([], model('tool-aware-model', ['tool-calling'])), 'coordinator');
  assert.equal(allocateNextModelRole(models, model('whisper-large-v3')), null);
  const normalized = [
    ...models,
    { ...model('openai/gpt-oss-20b'), assignedRole: null },
  ].map((item) => ({ ...item, id: item.modelId, displayName: item.modelId, provider: 'groq' as const, credentialId: 'cred', enabled: true, isCustom: false, available: true, contextWindow: null, preferredRoles: [], priority: 1, fallbackModelId: null, healthStatus: 'healthy' as const, lastCheckedAt: null, lastError: null, createdAt: '', updatedAt: '' }));
  normalizeModelRoleAssignments(normalized);
  assert.equal(normalized[0].assignedRole, null);
  assert.equal(normalized[1].assignedRole, null);
  assert.equal(normalized[2].assignedRole, 'researcher');
});
