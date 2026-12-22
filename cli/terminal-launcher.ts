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

function startDetachedConsole(command: string, cwd: string): void {
  const result = spawnSync(
    process.env.ComSpec || 'cmd.exe',
    ['/d', '/c', 'start', '"Agentic Systems"', 'cmd.exe', '/d', '/k', command],
    { cwd, encoding: 'utf8', windowsHide: true, env: process.env },
  );

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      'Windows could not create the Agentic Systems console window.' +
      (result.stderr ? ' ' + result.stderr.trim() : ''),
    );
  }
}

function startWindowsTerminal(command: string, cwd: string): void {
  const result = spawnSync(
    process.env.ComSpec || 'cmd.exe',
    [
      '/d', '/c', 'start', '"Agentic Systems"',
      'wt.exe', '-w', 'new',
      'new-tab', '--title', 'Agentic Systems',
      '--startingDirectory', cwd,
      'cmd.exe', '/d', '/k', command,
    ],
    { cwd, encoding: 'utf8', windowsHide: true, env: process.env },
  );

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      'Windows Terminal could not be launched.' +
      (result.stderr ? ' ' + result.stderr.trim() : ''),
    );
  }
}

export async function launchExternalTerminal(): Promise<void> {
  if (process.platform !== 'win32') {
    throw new Error('External terminal window launching is currently implemented for Windows only.');
  }

  const cwd = process.cwd();
  const command = buildChildCommand();

  // Resolve the executable before attempting the launch. Directly spawning
  // wt.exe can report success even when it only forwards a request or exits.
  const lookup = spawnSync('where.exe', ['wt.exe'], {
    encoding: 'utf8',
    windowsHide: true,
  });

  if (!lookup.error && lookup.status === 0 && lookup.stdout.trim()) {
    startWindowsTerminal(command, cwd);
    return;
  }

  // Windows Terminal is not installed or its app execution alias is disabled.
  // Open a genuine standalone classic console rather than drawing a fake UI.
  startDetachedConsole(command, cwd);
}
