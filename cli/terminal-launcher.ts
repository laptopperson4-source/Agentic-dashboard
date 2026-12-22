import { spawn } from 'node:child_process';
import path from 'node:path';

function quote(value: string): string {
  return '"' + value.replace(/"/g, '""') + '"';
}

function buildChildCommand(): string {
  const entry = path.resolve(process.argv[1] || 'cli/agentic.ts');
  // Load tsx explicitly: the new terminal is a fresh Node process and does
  // not inherit the npm/tsx executable's loader state.
  return 'set "AGENTIC_TERMINAL_CHILD=1" && ' +
    quote(process.execPath) + ' --import tsx ' + quote(entry);
}

function detachedStart(executable: string, args: string[], cwd: string): void {
  const child = spawn(executable, args, {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, AGENTIC_TERMINAL_CHILD: '1' },
  });
  child.unref();
}

function launchClassicConsole(command: string, cwd: string): void {
  // "start" is a cmd built-in; it creates a new, independent console window.
  detachedStart('cmd.exe', ['/d', '/c', 'start', '"Agentic Systems"', 'cmd.exe', '/d', '/k', command], cwd);
}

export async function launchExternalTerminal(): Promise<void> {
  if (process.platform !== 'win32') {
    throw new Error('External terminal window launching is currently implemented for Windows only.');
  }

  const cwd = process.cwd();
  const command = buildChildCommand();

  // Windows Terminal may forward this request to its already-running process.
  // The child command sets its own mode flag, so it does not depend on the
  // existing Windows Terminal process inheriting this process's environment.
  try {
    await new Promise<void>((resolve, reject) => {
      const terminal = spawn('wt.exe', [
        '-w', 'new',
        'new-tab',
        '--title', 'Agentic Systems',
        '--startingDirectory', cwd,
        'cmd.exe', '/d', '/k', command,
      ], {
        cwd,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: { ...process.env, AGENTIC_TERMINAL_CHILD: '1' },
      });

      terminal.once('error', reject);
      terminal.once('spawn', () => {
        terminal.unref();
        resolve();
      });
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') throw error;
    launchClassicConsole(command, cwd);
  }
}
