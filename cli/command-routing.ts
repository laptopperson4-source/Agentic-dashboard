const SYSTEM_LEVEL_COMMANDS = new Set(['help', 'doctor', 'install', 'update', 'uninstall']);

export function shouldLaunchDesktopTerminal(command: string | undefined, terminalSession: boolean): boolean {
  if (terminalSession) return false;
  if (!command) return true;
  return !SYSTEM_LEVEL_COMMANDS.has(command.toLowerCase());
}
