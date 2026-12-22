import { spawn } from 'node:child_process';
import path from 'node:path';

function quoteWindowsArgument(value: string): string {
  return '"' + value.replace(/"/g, '\\"') + '"';
}

function buildChildCommand(): string {
  const entry = path.resolve(process.argv[1] || 'cli/agentic.ts');
  const args = [
    process.execPath,
    ...process.execArgv,
    entry,
  ];
  return args.map(quoteWindowsArgument).join(' ');
}

function launchClassicConsole(command: string): void {
  const child = spawn(
    'cmd.exe',
    ['/d', '/c', 'start', '', 'cmd.exe', '/d', '/k', command],
    { cwd: process.cwd(), detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, AGENTIC_TERMINAL_CHILD: '1' } },
  );
  child.unref();
}

export async function launchExternalTerminal(): Promise<void> {
  if (process.platform !== 'win32') {
    throw new Error('External terminal window launching is currently implemented for Windows only.');
  }

  const cwd = process.cwd();
  const command = buildChildCommand();

  await new Promise<void>((resolve, reject) => {
    const terminal = spawn(
      'wt.exe',
      [
        '-w', 'new',
        'new-tab',
        '--title', 'Agentic Systems',
        '--startingDirectory', cwd,
        'cmd.exe', '/d', '/k', command,
      ],
      { cwd, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, AGENTIC_TERMINAL_CHILD: '1' } },
    );

    terminal.once('spawn', () => {
      terminal.unref();
      resolve();
    });

    terminal.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') {
        reject(error);
        return;
      }

      try {
        launchClassicConsole(command);
        resolve();
      } catch (fallbackError) {
        reject(fallbackError);
      }
    });
  });
}
