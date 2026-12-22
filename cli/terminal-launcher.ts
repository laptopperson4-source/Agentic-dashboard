import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);

function spawnDetached(executable: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd, detached: true, stdio: 'ignore', windowsHide: false, env: process.env,
    });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

export async function launchDesktopTerminal(): Promise<void> {
  const appRoot = process.cwd();
  const builtMain = path.join(appRoot, 'out', 'main', 'index.js');
  if (fs.existsSync(builtMain)) {
    await spawnDetached(require('electron') as string, [appRoot], appRoot);
    return;
  }
  const viteCli = path.join(appRoot, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js');
  if (!fs.existsSync(viteCli)) {
    throw new Error('Agentic Terminal dependencies are not installed. Run npm install, then try again.');
  }
  await spawnDetached(process.execPath, [viteCli, 'dev'], appRoot);
}
