import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function spawnDetached(
  executable: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd,
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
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

export async function launchDesktopTerminal(): Promise<void> {
  const workspace = process.cwd();
  const env = { ...process.env, AGENTIC_WORKDIR: workspace };
  const builtMain = path.join(appRoot, 'out', 'main', 'index.js');

  await ensureElectronBinary();

  if (fs.existsSync(builtMain)) {
    const electronExecutable = require('electron') as string;
    await spawnDetached(electronExecutable, [appRoot], appRoot, env);
    return;
  }

  const viteCli = path.join(appRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js');
  if (!fs.existsSync(viteCli)) {
    throw new Error('Agentic Terminal dependencies are not installed. Run npm install, then try again.');
  }

  await spawnDetached(process.execPath, [viteCli, 'dev'], appRoot, env);
}
