import { spawn } from 'node:child_process';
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

export async function launchDesktopTerminal(): Promise<void> {
  const workspace = process.cwd();
  const env = { ...process.env, AGENTIC_WORKDIR: workspace };
  const builtMain = path.join(appRoot, 'out', 'main', 'index.js');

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
