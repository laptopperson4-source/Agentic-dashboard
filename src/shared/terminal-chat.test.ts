import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAddressedChatInput, parseAddressedTaskInput, parseDirectChatInput } from './terminal-chat.ts';

test('parses team and agent mentions into direct terminal conversations', () => {
  assert.deepEqual(parseAddressedChatInput('@team summarize the active work'), {
    agentId: 'team',
    message: 'summarize the active work',
  });
  assert.deepEqual(parseAddressedChatInput('@developer inspect the failing task'), {
    agentId: 'developer',
    message: 'inspect the failing task',
  });
  assert.equal(parseAddressedChatInput('@agt_123 preserve spaces in this message'), null);
  assert.equal(parseAddressedChatInput('@NexaPulse inspect this'), null);
});

test('rejects incomplete or empty addressed messages', () => {
  assert.equal(parseAddressedChatInput('@team'), null);
  assert.equal(parseAddressedChatInput('@developer   '), null);
  assert.equal(parseAddressedChatInput('ordinary shell input'), null);
});


test('parses addressed terminal task directives separately from direct chat', () => {
  assert.deepEqual(parseAddressedTaskInput('@team refactor the task router'), {
    target: 'team',
    task: 'refactor the task router',
  });
  assert.deepEqual(parseAddressedTaskInput('@coordinator inspect and delegate this work'), {
    target: 'coordinator',
    task: 'inspect and delegate this work',
  });
  assert.equal(parseAddressedTaskInput('@coordinator-7321f inspect and delegate this work'), null);
  assert.deepEqual(parseDirectChatInput('/chat @coordinator what are you working on?'), {
    agentId: 'coordinator',
    message: 'what are you working on?',
  });
  assert.equal(parseDirectChatInput('/chat @coordinator-7321f what are you working on?'), null);
  assert.equal(parseDirectChatInput('@coordinator-7321f inspect this'), null);
  assert.equal(parseAddressedTaskInput('/chat coordinator hello'), null);
});
