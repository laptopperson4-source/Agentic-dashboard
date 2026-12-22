import assert from 'node:assert/strict';
import test from 'node:test';
import './terminal-build.test.ts';
import { shouldLaunchDesktopTerminal } from './command-routing.ts';

test('normal Agentic commands are routed into the custom terminal', () => {
  assert.equal(shouldLaunchDesktopTerminal('status', false), true);
  assert.equal(shouldLaunchDesktopTerminal('run', false), true);
  assert.equal(shouldLaunchDesktopTerminal('setup', false), true);
});

test('commands already running inside Agentic Terminal stay in the current PTY', () => {
  assert.equal(shouldLaunchDesktopTerminal('status', true), false);
  assert.equal(shouldLaunchDesktopTerminal('run', true), false);
  assert.equal(shouldLaunchDesktopTerminal(undefined, true), false);
});

test('no-argument launch opens the terminal only from outside a terminal session', () => {
  assert.equal(shouldLaunchDesktopTerminal(undefined, false), true);
});

test('help and system troubleshooting remain available outside the terminal', () => {
  assert.equal(shouldLaunchDesktopTerminal('help', false), false);
  assert.equal(shouldLaunchDesktopTerminal('doctor', false), false);
  assert.equal(shouldLaunchDesktopTerminal('update', false), false);
});
