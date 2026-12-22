import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAddressedChatInput } from './terminal-chat.ts';

test('parses team and agent mentions into direct terminal conversations', () => {
  assert.deepEqual(parseAddressedChatInput('@team summarize the active work'), {
    agentId: 'team',
    message: 'summarize the active work',
  });
  assert.deepEqual(parseAddressedChatInput('@developer inspect the failing task'), {
    agentId: 'developer',
    message: 'inspect the failing task',
  });
  assert.deepEqual(parseAddressedChatInput('@agt_123 preserve spaces in this message'), {
    agentId: 'agt_123',
    message: 'preserve spaces in this message',
  });
});

test('rejects incomplete or empty addressed messages', () => {
  assert.equal(parseAddressedChatInput('@team'), null);
  assert.equal(parseAddressedChatInput('@developer   '), null);
  assert.equal(parseAddressedChatInput('ordinary shell input'), null);
});
