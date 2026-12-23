import test from 'node:test';
import assert from 'node:assert/strict';
import { findFoxIncompatibleAssignments } from './terminal-activity.ts';

const agent = (id: string, assignedModelId: string | null, role: 'developer' | 'researcher' = 'developer') => ({
  id, name: id, role, assignedModelId,
});
const model = (id: string, modelId: string, enabled = true, available = true, capabilities: ('audio-output' | 'general-text' | 'coding')[] = []) => ({
  id, modelId, displayName: modelId, provider: 'test', enabled, available, capabilities,
});

test('Fox ignores disabled, unavailable, and detached speech-model assignments', () => {
  const agents = [
    agent('disabled', 'off'),
    agent('unavailable', 'down'),
    agent('detached', null),
  ];
  const models = [
    model('off', 'canopylabs/orpheus-arabic-saudi', false),
    model('down', 'canopylabs/orpheus-arabic-saudi', true, false),
  ];
  assert.deepEqual(findFoxIncompatibleAssignments(agents, models), []);
});

test('Fox flags only enabled and available models that runtime role eligibility rejects', () => {
  const agents = [
    agent('speech', 'speech'),
    agent('guard', 'guard'),
    agent('chat', 'chat'),
  ];
  const models = [
    model('speech', 'canopylabs/orpheus-arabic-saudi'),
    model('guard', 'meta-llama/prompt-guard-2-86m'),
    model('chat', 'openai/gpt-oss-20b', true, true, ['general-text']),
  ];
  assert.deepEqual(findFoxIncompatibleAssignments(agents, models).map((item) => item.id), ['speech', 'guard']);
});
