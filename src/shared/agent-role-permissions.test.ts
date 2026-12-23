import assert from 'node:assert/strict';
import test from 'node:test';
import { isAgentCommandAllowed, isAgentToolAllowed } from './agent-role-permissions.ts';

test('coordinator can coordinate but cannot implement or execute project commands', () => {
  assert.equal(isAgentToolAllowed('coordinator', 'delegate_task'), true);
  assert.equal(isAgentToolAllowed('coordinator', 'finalize_objective'), true);
  assert.equal(isAgentToolAllowed('coordinator', 'read_file'), true);
  assert.equal(isAgentToolAllowed('coordinator', 'send_message'), true);
  assert.equal(isAgentToolAllowed('coordinator', 'web_search'), false);
  assert.equal(isAgentToolAllowed('coordinator', 'inspect_media'), false);
  assert.equal(isAgentToolAllowed('coordinator', 'read_skill'), false);
  assert.equal(isAgentToolAllowed('coordinator', 'write_file'), false);
  assert.equal(isAgentToolAllowed('coordinator', 'run_command'), false);
  assert.equal(isAgentToolAllowed('coordinator', 'install_dependencies'), false);
});

test('developer is the only role allowed to write project files and install dependencies', () => {
  assert.equal(isAgentToolAllowed('developer', 'write_file'), true);
  assert.equal(isAgentToolAllowed('developer', 'install_skill'), true);
  assert.equal(isAgentToolAllowed('developer', 'install_skill_dependencies'), true);
  assert.equal(isAgentToolAllowed('developer', 'run_skill_script'), true);
  assert.equal(isAgentToolAllowed('developer', 'install_dependencies'), true);
  for (const role of ['architect', 'researcher', 'reviewer', 'tester', 'debugger', 'coordinator'] as const) {
    assert.equal(isAgentToolAllowed(role, 'write_file'), false, role + ' must not write project files');
    assert.equal(isAgentToolAllowed(role, 'install_dependencies'), false, role + ' must not install dependencies');
  }
});

test('tester and debugger may execute commands but may not edit files', () => {
  for (const role of ['tester', 'debugger'] as const) {
    assert.equal(isAgentToolAllowed(role, 'run_command'), true);
    assert.equal(isAgentToolAllowed(role, 'write_file'), false);
  }
  assert.equal(isAgentToolAllowed('reviewer', 'run_command'), false);
  assert.equal(isAgentToolAllowed('architect', 'run_command'), false);
  assert.equal(isAgentToolAllowed('researcher', 'run_command'), false);
});

test('only the coordinator may delegate or finalize objective work', () => {
  assert.equal(isAgentToolAllowed('coordinator', 'delegate_task'), true);
  assert.equal(isAgentToolAllowed('coordinator', 'finalize_objective'), true);
  for (const role of ['architect', 'researcher', 'developer', 'reviewer', 'tester', 'debugger'] as const) {
    assert.equal(isAgentToolAllowed(role, 'delegate_task'), false);
    assert.equal(isAgentToolAllowed(role, 'finalize_objective'), false);
  }
});


test('tester and debugger can run checks but cannot install dependencies through run_command', () => {
  for (const role of ['tester', 'debugger'] as const) {
    assert.equal(isAgentCommandAllowed(role, 'project-test'), true);
    assert.equal(isAgentCommandAllowed(role, 'project-lint'), true);
    assert.equal(isAgentCommandAllowed(role, 'git-diff'), true);
    assert.equal(isAgentCommandAllowed(role, 'install-dependencies'), false);
  }
});

test('only developers may invoke dependency installation commands', () => {
  assert.equal(isAgentCommandAllowed('developer', 'install-dependencies'), true);
  for (const role of ['architect', 'researcher', 'reviewer', 'tester', 'debugger', 'coordinator'] as const) {
    assert.equal(isAgentCommandAllowed(role, 'install-dependencies'), false);
  }
});

test('unlisted tools and commands are denied by default', () => {
  for (const role of ['architect', 'researcher', 'developer', 'reviewer', 'tester', 'debugger', 'coordinator'] as const) {
    assert.equal(isAgentToolAllowed(role, 'run_skill_script'), false);
    assert.equal(isAgentToolAllowed(role, 'unknown_tool'), false);
    assert.equal(isAgentCommandAllowed(role, 'arbitrary-shell-command'), false);
  }
});
