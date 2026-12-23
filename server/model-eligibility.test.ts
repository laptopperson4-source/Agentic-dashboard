import assert from 'node:assert/strict';
import test from 'node:test';
import type { AgentInstance, ModelCapability, ModelRecord } from '../src/shared/types.ts';
import { detachIneligibleAgents, isModelEligibleForRole, normalizeModelRoleAssignments } from './model-routing.ts';

const model = (modelId: string, capabilities: ModelCapability[] = ['general-text']) =>
  ({ id: modelId, modelId, capabilities, capabilitiesSource: 'inferred', assignedRole: null, preferredRoles: ['developer'] }) as unknown as ModelRecord;

test('speech models cannot hold any role', () => {
  for (const id of ['tts-1', 'gpt-4o-mini-tts', 'playai-dialog', 'eleven_multilingual_v2', 'speech-02', 'sonic-2', 'kokoro-82m', 'gpt-audio', 'gpt-4o-realtime-preview', 'whisper-large-v3', 'aura-asteria-en']) {
    assert.equal(isModelEligibleForRole(model(id), 'developer'), false, id);
  }
  assert.equal(isModelEligibleForRole(model('house-model-7', ['general-text', 'audio-output']), 'developer'), false);
});

test('ordinary chat models stay eligible', () => {
  for (const id of ['gpt-4o', 'gemini-2.5-flash', 'llama-3.3-70b-versatile', 'claude-sonnet', 'qwen3-coder', 'mistral-large', 'supersonic-coder']) {
    assert.equal(isModelEligibleForRole(model(id), 'developer'), true, id);
  }
  assert.equal(isModelEligibleForRole(model('omni', ['audio-output', 'coding']), 'developer'), true);
});

test('automatic assignment skips speech models and stale assignments are removed', () => {
  const models = [model('tts-1'), model('gpt-4o')];
  models[0].assignedRole = 'developer';
  normalizeModelRoleAssignments(models);
  assert.equal(models[0].assignedRole, null);
  assert.deepEqual(models[0].preferredRoles, []);
  assert.ok(models[1].assignedRole);
  const agents = [{ role: 'developer', assignedModelId: 'tts-1', assignedCredentialId: 'c' }] as AgentInstance[];
  detachIneligibleAgents(agents, models);
  assert.equal(agents[0].assignedModelId, null);
});
