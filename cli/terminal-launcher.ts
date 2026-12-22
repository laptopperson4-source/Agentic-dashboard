import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';

function quote(value: string): string {
  return '"' + value.replace(/"/g, '""') + '"';
}

function buildChildCommand(): string {
  const entry = path.resolve(process.argv[1] || 'cli/agentic.ts');
  return 'set "AGENTIC_TERMINAL_CHILD=1" && ' +
    quote(process.execPath) + ' --import tsx ' + quote(entry);
}

function spawnDetached(
  executable: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(executable, args, {
      cwd,
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });

    child.once('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });

    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve();
    });
  });
}

async function startClassicConsole(command: string, cwd: string): Promise<void> {
  await spawnDetached(
    process.env.ComSpec || 'cmd.exe',
    ['/d', '/k', command],
    cwd,
    process.env,
  );
}

async function startWindowsTerminal(command: string, cwd: string): Promise<void> {
  await spawnDetached(
    'wt.exe',
    [
      '-w', 'new',
      'new-tab',
      '--title', 'Agentic Systems',
      '--startingDirectory', cwd,
      'cmd.exe', '/d', '/k', command,
    ],
    cwd,
    process.env,
  );
}

export async function launchExternalTerminal(): Promise<void> {
  if (process.platform !== 'win32') {
    throw new Error('External terminal window launching is currently implemented for Windows only.');
  }

  const cwd = process.cwd();
  const command = buildChildCommand();

  const lookup = spawnSync('where.exe', ['wt.exe'], {
    encoding: 'utf8',
    windowsHide: true,
  });

  if (!lookup.error && lookup.status === 0 && lookup.stdout.trim()) {
    try {
      await startWindowsTerminal(command, cwd);
      return;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write('Windows Terminal could not be started (' + reason + '). Falling back to a classic console window.\n');
    }
  } else {
    process.stderr.write('Windows Terminal was not found. Opening a classic console window instead.\n');
  }

  try {
    await startClassicConsole(command, cwd);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error('Could not open an external Agentic terminal window: ' + reason);
  }
}
