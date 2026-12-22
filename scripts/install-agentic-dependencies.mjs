#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const isCi = /^(1|true)$/i.test(process.env.CI ?? '');

function log(message) {
  console.log('[Agentic setup] ' + message);
}

function findCommand(command) {
  const lookup = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = spawnSync(lookup, [command], { encoding: 'utf8', windowsHide: true });
  return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : null;
}

async function checkNodeDependencies() {
  const dependencies = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
  };
  const missing = [];
  for (const name of Object.keys(dependencies)) {
    // Verify that npm actually placed the package in node_modules. Do not use
    // require.resolve(): declaration-only packages (for example @types/node)
    // often have no JavaScript entry point and are not loadable at runtime.
    const packagePath = path.join(root, 'node_modules', ...name.split('/'));
    try {
      await fs.access(packagePath);
    } catch {
      missing.push(name);
    }
  }
  if (missing.length) {
    throw new Error('The following declared npm dependencies are missing: ' + missing.join(', ') + '. Run npm install again.');
  }
  log('Verified ' + Object.keys(dependencies).length + ' declared npm dependencies, including Electron, the PTY backend, xterm.js, the dashboard and provider SDKs.');
}

function checkSystemTools() {
  const git = findCommand('git');
  if (git) log('Git detected: ' + git);
  else log('Git was not found. Agentic can start, but Git-backed skill imports and Git project commands will be unavailable until Git is installed.');

  const tar = findCommand('tar');
  if (tar) log('tar detected: ' + tar);
  else log('tar was not found. Automatic FFmpeg archive extraction may fail on this system.');

  const python = findCommand(process.platform === 'win32' ? 'py' : 'python3');
  if (python) log('Python detected for projects and skills that explicitly require it: ' + python);
  else log('Python is optional for Agentic itself. Python-based projects and skills must provide their own Python runtime.');
}

async function installManagedTools() {
  if (isCi && process.env.AGENTIC_FORCE_VIDEO_TOOL_INSTALL !== '1') {
    log('Skipping large video-tool downloads in CI.');
    return;
  }
  const installer = path.join(root, 'scripts', 'install-video-tools.mjs');
  const result = spawnSync(process.execPath, [installer], {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true,
    env: process.env,
  });
  if (result.error || result.status !== 0) {
    log('Video-tool setup did not complete during postinstall. Agentic will retry it when video processing is first requested.');
  }
}

try {
  await checkNodeDependencies();
  checkSystemTools();
  await installManagedTools();
  log('Dependency setup finished.');
} catch (error) {
  console.error('[Agentic setup] ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
