import readline from 'node:readline';

const RESET = '\x1b[0m';
const DIM = '\x1b[2m';
const BOLD = '\x1b[1m';
const CYAN = '\x1b[36m';
const YELLOW = '\x1b[33m';
const WHITE = '\x1b[37m';

function line(char = '─'): string {
  const width = Math.max(60, Math.min(process.stdout.columns || 100, 120));
  return char.repeat(width);
}

function renderHeader(): void {
  process.stdout.write('\x1b[2J\x1b[H');
  process.stdout.write(BOLD + CYAN + 'AGENTIC SYSTEMS' + RESET + '  ' + DIM + 'Autonomous Development Workspace' + RESET + '\n');
  process.stdout.write(DIM + 'INTERACTIVE TERMINAL  ·  UI PREVIEW' + RESET + '\n');
  process.stdout.write(line() + '\n');
  process.stdout.write(BOLD + 'RUNTIME' + RESET + '  ' + YELLOW + '○ NOT CONNECTED' + RESET + '    ' + BOLD + 'SESSION' + RESET + '  Preview    ' + BOLD + 'AGENTS' + RESET + '  0 active\n');
  process.stdout.write(line() + '\n\n');
}

function renderWelcome(): void {
  process.stdout.write(BOLD + WHITE + 'Agentic Terminal' + RESET + '\n');
  process.stdout.write('A single, full-width workspace for team conversations and live execution activity.\n\n');
  process.stdout.write(CYAN + 'TEAM' + RESET + '  @team\n');
  process.stdout.write(DIM + 'Architect · Researcher · Developer · Reviewer · Tester · Debugger · Coordinator · Helpers' + RESET + '\n\n');
  process.stdout.write(line('·') + '\n');
  process.stdout.write(BOLD + 'ACTIVITY STREAM' + RESET + '  ' + DIM + 'Live agent events will appear here' + RESET + '\n\n');
  process.stdout.write(DIM + 'No activity yet. The command interface is being reviewed before execution features are connected.' + RESET + '\n\n');
  process.stdout.write(line('·') + '\n');
  process.stdout.write(DIM + 'Type /help to preview available command groups, /clear to reset this view, or /exit to close.' + RESET + '\n\n');
}

function renderHelp(): void {
  process.stdout.write('\n' + BOLD + 'COMMAND GROUPS' + RESET + '\n');
  process.stdout.write('  /agents       View and address available agents\n');
  process.stdout.write('  /work         View objectives and task progress\n');
  process.stdout.write('  /runtime      Runtime health and controls\n');
  process.stdout.write('  /models       Configured models and role assignments\n');
  process.stdout.write('  /help         Show this help\n');
  process.stdout.write('  /clear        Clear the terminal view\n');
  process.stdout.write('  /exit         Close Agentic Terminal\n');
  process.stdout.write('\n' + DIM + 'Preview only: these commands are not connected to the runtime yet.' + RESET + '\n\n');
}

export async function launchTerminalPreview(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stdout.write('Agentic Terminal requires an interactive TTY.\n');
    return;
  }

  renderHeader();
  renderWelcome();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl.setPrompt(BOLD + CYAN + 'agentic ' + RESET + DIM + '› ' + RESET);
  rl.prompt();

  await new Promise<void>((resolve) => {
    rl.on('line', (raw) => {
      const input = raw.trim();
      if (input === '/exit' || input === 'exit' || input === 'quit') {
        rl.close();
        return;
      }
      if (input === '/help' || input === 'help') renderHelp();
      else if (input === '/clear') {
        renderHeader();
        renderWelcome();
      } else if (input) {
        process.stdout.write('\n' + YELLOW + 'Preview only' + RESET + ': ' + input + '\n');
        process.stdout.write('Command execution and agent conversations will be connected after the interface is approved.\n\n');
      }
      rl.prompt();
    });
    rl.on('close', resolve);
    rl.on('SIGINT', () => rl.close());
  });
}
