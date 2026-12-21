import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyModelTaskType, classifyProviderFailure, inferModelCapabilities, isGeminiVideoInputModel, isModelEligibleForRole, normalizeModelRoleAssignments, roleCapabilityScore } from './model-routing.ts';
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


test('Gemini video eligibility recognizes current model families despite missing modality metadata', () => {
  const base = {
    capabilities: ['general-text'] as ModelRecord['capabilities'],
    capabilitiesSource: 'provider-reported' as ModelRecord['capabilitiesSource'],
    enabled: true,
  };
  assert.equal(isGeminiVideoInputModel({ ...base, provider: 'google-gemini', modelId: 'gemini-2.5-flash' }), true);
  assert.equal(isGeminiVideoInputModel({ ...base, provider: 'google-gemini', modelId: 'gemini-3.1-pro-preview' }), true);
  assert.equal(isGeminiVideoInputModel({ ...base, provider: 'google-gemini', modelId: 'gemini-embedding-001' }), false);
  assert.equal(isGeminiVideoInputModel({ ...base, provider: 'groq', modelId: 'gemini-2.5-flash' }), false);
  assert.equal(isGeminiVideoInputModel({ ...base, provider: 'google-gemini', modelId: 'custom-text-model' }), false);
  assert.equal(isGeminiVideoInputModel({
    ...base, provider: 'google-gemini', modelId: 'custom-vision-model',
    capabilities: ['general-text', 'vision'],
  }), true);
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


test('automatic role assignments match model capabilities and exclude non-chat endpoints', () => {
  const makeRecord = (modelId: string, capabilities: ModelRecord['capabilities'], assignedRole: ModelRecord['assignedRole'], source: ModelRecord['roleAssignmentSource'] = 'automatic'): ModelRecord => ({
    id: modelId,
    modelId,
    displayName: modelId,
    provider: 'groq',
    credentialId: 'cred',
    enabled: true,
    isCustom: false,
    available: true,
    capabilities,
    capabilitiesSource: 'provider-reported',
    contextWindow: null,
    preferredRoles: [],
    assignedRole,
    roleAssignmentSource: source,
    priority: 1,
    fallbackModelId: null,
    healthStatus: 'healthy',
    lastCheckedAt: null,
    lastError: null,
    createdAt: '',
    updatedAt: '',
  });
  const models = [
    makeRecord('whisper-large-v3', ['transcription'], 'developer'),
    makeRecord('canopylabs/orpheus-v1-english', ['audio-output'], 'architect'),
    makeRecord('generic-chat', ['general-text'], 'reviewer'),
    makeRecord('coding-model', ['coding', 'general-text'], 'architect'),
    makeRecord('tool-aware-model', ['tool-calling', 'general-text'], 'developer'),
    makeRecord('manually-selected-model', ['general-text'], 'reviewer', 'manual'),
  ];
  normalizeModelRoleAssignments(models);
  assert.equal(models[0].assignedRole, null);
  assert.equal(models[1].assignedRole, null);
  assert.equal(models[3].assignedRole, 'developer');
  assert.equal(models[4].assignedRole, 'coordinator');
  assert.equal(models[5].assignedRole, 'reviewer');
  assert.equal(models[5].roleAssignmentSource, 'manual');
  assert.equal(models[2].assignedRole, 'researcher');
});


test('legacy eligible role assignments and priorities survive capability migration', () => {
  const legacyModel = (modelId: string, assignedRole: ModelRecord['assignedRole'], priority: number): ModelRecord => ({
    id: modelId,
    modelId,
    displayName: modelId,
    provider: 'groq',
    credentialId: 'cred',
    enabled: true,
    isCustom: false,
    available: true,
    capabilities: ['coding', 'general-text'],
    capabilitiesSource: 'provider-reported',
    contextWindow: null,
    preferredRoles: [],
    assignedRole,
    priority,
    fallbackModelId: null,
    healthStatus: 'healthy',
    lastCheckedAt: null,
    lastError: null,
    createdAt: '',
    updatedAt: '',
  });
  const first = legacyModel('legacy-coding-one', 'developer', 2);
  const second = legacyModel('legacy-coding-two', 'reviewer', 4);
  const whisper = legacyModel('whisper-large-v3', 'tester', 1);

  normalizeModelRoleAssignments([first, second, whisper]);

  assert.equal(first.assignedRole, 'developer');
  assert.equal(second.assignedRole, 'reviewer');
  assert.equal(first.roleAssignmentSource, 'manual');
  assert.equal(second.roleAssignmentSource, 'manual');
  assert.equal(first.priority, 2);
  assert.equal(second.priority, 4);
  assert.equal(whisper.assignedRole, null);
});
