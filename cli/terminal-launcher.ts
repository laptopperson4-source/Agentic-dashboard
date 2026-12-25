import { buildId } from '../server/build-id.ts';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectTerminalBuildSources, isTerminalBuildStale } from './terminal-build.ts';

const require = createRequire(import.meta.url);
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function spawnDetached(
  executable: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  windowsHide = false,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd,
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}


async function isDashboardHealthy(url: string): Promise<boolean> {
  try {
    const response = await fetch(new URL('/api/health', url), { signal: AbortSignal.timeout(1200) });
    if (!response.ok) return false;
    const payload = await response.json() as { ok?: unknown };
    return payload.ok === true;
  } catch {
    return false;
  }
}

async function ensureDashboardServer(env: NodeJS.ProcessEnv): Promise<string> {
  const url = env.AGENTIC_DASHBOARD_URL || ('http://127.0.0.1:' + (env.PORT || '7331'));
  if (await isDashboardHealthy(url)) {
    // A server started before an update would keep running the old code.
    const running = await fetch(new URL('/api/health', url)).then((r) => r.json() as Promise<{ build?: string }>);
    if (env.AGENTIC_DASHBOARD_URL || running.build === buildId(appRoot)) return url;
    const stopped = await fetch(new URL('/api/shutdown', url), { method: 'POST', headers: { 'x-agentic-launcher': '1' } }).then((r) => r.ok, () => false);
    if (!stopped) throw new Error('An older Agentic server is still running at ' + url + '. Stop it once, then run agentic again.');
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  const tsxCli = path.join(appRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (!fs.existsSync(tsxCli)) throw new Error('Agentic server dependencies are missing. Complete npm install before launching the terminal.');
  await spawnDetached(process.execPath, [tsxCli, path.join(appRoot, 'server.ts')], appRoot, {
    ...env,
    AGENTIC_DASHBOARD_URL: url,
  }, true);

  const startedAt = Date.now();
  while (Date.now() - startedAt < 30000) {
    if (await isDashboardHealthy(url)) return url;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('The Agentic dashboard server did not become healthy at ' + url + '. Check whether the configured port is already in use.');
}

async function ensureElectronBinary(): Promise<void> {
  const electronPackagePath = path.join(appRoot, 'node_modules', 'electron', 'package.json');
  const electronPackage = JSON.parse(fs.readFileSync(electronPackagePath, 'utf8')) as {
    version: string;
    bin?: Record<string, string>;
  };
  const dist = path.join(appRoot, 'node_modules', 'electron', 'dist');
  const binaryPath = process.platform === 'win32'
    ? path.join(dist, 'electron.exe')
    : process.platform === 'darwin'
      ? path.join(dist, 'Electron.app', 'Contents', 'MacOS', 'Electron')
      : path.join(dist, 'electron');

  if (fs.existsSync(binaryPath)) return;

  const installEntry = electronPackage.bin?.['install-electron'];
  if (!installEntry) throw new Error('Electron binary is missing and its installer entry point is unavailable.');
  const installScript = path.resolve(path.dirname(electronPackagePath), installEntry);
  process.stdout.write('[Agentic] Electron binary is missing. Installing Electron ' + electronPackage.version + '...\\n');
  const result = spawnSync(process.execPath, [installScript, '--no'], {
    cwd: appRoot,
    stdio: 'inherit',
    windowsHide: true,
    env: process.env,
    timeout: 15 * 60 * 1000,
  });
  if (result.error || result.status !== 0 || !fs.existsSync(binaryPath)) {
    throw new Error('Electron could not be installed. Check network access to Electron release downloads and retry npm install.');
  }
}

function ensureTerminalBuild(): void {
  const outputFiles = [
    path.join(appRoot, 'out', 'main', 'index.js'),
    path.join(appRoot, 'out', 'preload', 'index.cjs'),
    path.join(appRoot, 'out', 'renderer', 'index.html'),
  ];
  const sourceFiles = collectTerminalBuildSources(appRoot);
  if (!isTerminalBuildStale(sourceFiles, outputFiles)) return;

  const viteCli = path.join(appRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js');
  if (!fs.existsSync(viteCli)) {
    throw new Error('The Agentic Terminal build is missing or out of date, and electron-vite is unavailable. Run npm install and try again.');
  }

  process.stdout.write('[Agentic] Terminal build is missing or out of date. Rebuilding the desktop interface...\n');
  const result = spawnSync(process.execPath, [viteCli, 'build'], {
    cwd: appRoot,
    stdio: 'inherit',
    windowsHide: true,
    env: process.env,
    timeout: 15 * 60 * 1000,
  });
  if (result.error || result.status !== 0) {
    throw new Error('The Agentic Terminal build failed. Run npm run terminal:build to inspect the build error.');
  }
  if (isTerminalBuildStale(sourceFiles, outputFiles)) {
    throw new Error('The Agentic Terminal build completed but required output files are still missing or stale.');
  }
}

export async function launchDesktopTerminal(): Promise<void> {
  const workspace = process.cwd();
  const env = { ...process.env, AGENTIC_WORKDIR: workspace };
  const dashboardUrl = await ensureDashboardServer(env);
  const launchEnv = { ...env, AGENTIC_DASHBOARD_URL: dashboardUrl, AGENTIC_TERMINAL_SESSION: '1' };
  const builtMain = path.join(appRoot, 'out', 'main', 'index.js');

  await ensureElectronBinary();
  ensureTerminalBuild();

  if (fs.existsSync(builtMain)) {
    const electronExecutable = require('electron') as string;
    await spawnDetached(electronExecutable, [appRoot], appRoot, launchEnv);
    return;
  }

  const viteCli = path.join(appRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js');
  if (!fs.existsSync(viteCli)) {
    throw new Error('Agentic Terminal dependencies are not installed. Run npm install, then try again.');
  }

  await spawnDetached(process.execPath, [viteCli, 'dev'], appRoot, launchEnv, true);
}
