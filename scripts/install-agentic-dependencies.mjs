#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const isCi = /^(1|true)$/i.test(process.env.CI ?? '');
import fsSync from 'node:fs';

function log(message) {
  console.log('[Agentic setup] ' + message);
}


function launchTerminalAfterInstall() {
  const disabled = /^(1|true|yes)$/i.test(process.env.AGENTIC_NO_AUTOSTART ?? '');
  if (isCi || disabled) {
    log('Automatic terminal launch skipped (CI or AGENTIC_NO_AUTOSTART).');
    return;
  }
  const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const cliEntry = path.join(root, 'cli', 'agentic.ts');
  if (!fsSyncExists(tsxCli) || !fsSyncExists(cliEntry)) {
    log('Terminal launch skipped because the CLI runtime entry is unavailable.');
    return;
  }
  const child = spawn(process.execPath, [tsxCli, cliEntry], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    env: { ...process.env, AGENTIC_INSTALL_COMPLETE: '1' },
  });
  child.once('error', (error) => log('Could not open Agentic Terminal after installation: ' + error.message));
  child.unref();
  log('Dependencies are ready. Opening Agentic Terminal...');
}

function fsSyncExists(filePath) {
  try {
    return requireFsSync().existsSync(filePath);
  } catch {
    return false;
  }
}

function requireFsSync() {
  return fsSync;
}

function findCommand(command) {
  const lookup = process.platform === 'win32' ? 'where.exe' : 'which';
  const result = spawnSync(lookup, [command], { encoding: 'utf8', windowsHide: true });
  return result.status === 0 ? result.stdout.trim().split(/\r?\n/)[0] : null;
}


function electronBinaryPath() {
  const dist = path.join(root, 'node_modules', 'electron', 'dist');
  if (process.platform === 'win32') return path.join(dist, 'electron.exe');
  if (process.platform === 'darwin') return path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron');
  return path.join(dist, 'electron');
}

async function ensureElectronBinary() {
  const binaryPath = electronBinaryPath();
  try {
    await fs.access(binaryPath);
    log('Electron desktop binary is installed.');
    return;
  } catch {
    // Electron 42+ intentionally stopped downloading its binary during npm
    // postinstall. Invoke the install-electron entry shipped by the already
    // installed Electron package instead of relying on a user's manual npx.
  }

  const electronPackagePath = path.join(root, 'node_modules', 'electron', 'package.json');
  const electronPackage = JSON.parse(await fs.readFile(electronPackagePath, 'utf8'));
  const installEntry = electronPackage.bin?.['install-electron'];
  if (typeof installEntry !== 'string') {
    throw new Error('The installed Electron package does not expose its install-electron binary.');
  }
  const installScript = path.resolve(path.dirname(electronPackagePath), installEntry);
  await fs.access(installScript);

  log('Electron desktop binary is missing. Downloading Electron ' + electronPackage.version + ' for ' + process.platform + '-' + process.arch + '...');
  let lastStatus = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    log('Electron binary download attempt ' + attempt + ' of 3.');
    const result = spawnSync(process.execPath, [installScript, '--no'], {
      cwd: root,
      stdio: 'inherit',
      windowsHide: true,
      env: process.env,
      timeout: 15 * 60 * 1000,
    });
    if (result.error) {
      lastStatus = result.error.message;
    } else if (result.status === 0) {
      try {
        await fs.access(binaryPath);
        log('Electron desktop binary downloaded and verified.');
        return;
      } catch {
        lastStatus = 'Installer exited successfully but the Electron executable is still missing.';
      }
    } else {
      lastStatus = 'install-electron exited with code ' + String(result.status);
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 3000));
  }

  const mirrorHint = process.env.ELECTRON_MIRROR
    ? ' Check the configured ELECTRON_MIRROR value.'
    : ' If GitHub release downloads are blocked on this network, configure ELECTRON_MIRROR or the documented Electron proxy variables.';
  throw new Error('Could not download the Electron desktop binary after 3 attempts. ' + String(lastStatus) + '.' + mirrorHint);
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
  await ensureElectronBinary();
  checkSystemTools();
  await installManagedTools();
  log('Dependency setup finished.');
  launchTerminalAfterInstall();
} catch (error) {
  console.error('[Agentic setup] ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
