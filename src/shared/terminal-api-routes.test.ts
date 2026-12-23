import assert from 'node:assert/strict';
import test from 'node:test';
import { isTerminalApiRouteAllowed } from './terminal-api-routes.ts';

test('terminal IPC permits task submission required for agent execution', () => {
  assert.equal(isTerminalApiRouteAllowed('/api/tasks'), true);
  assert.equal(isTerminalApiRouteAllowed('/api/tasks?source=terminal'), true);
});

test('terminal IPC rejects unapproved task paths and unrelated API routes', () => {
  assert.equal(isTerminalApiRouteAllowed('/api/tasks/123'), false);
  assert.equal(isTerminalApiRouteAllowed('/api/credentials'), false);
  assert.equal(isTerminalApiRouteAllowed('/api/admin'), false);
  assert.equal(isTerminalApiRouteAllowed('https://example.com/api/tasks'), false);
});
