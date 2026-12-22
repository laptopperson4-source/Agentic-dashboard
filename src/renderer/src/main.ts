import './style.css';
import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Terminal root element is missing.');

root.innerHTML = `
<main class="terminal-app">
  <section class="terminal-stage">
    <div id="terminal" aria-label="Interactive Agentic terminal"></div>
  </section>
</main>`;

const terminalElement = document.querySelector<HTMLDivElement>('#terminal')!;
const terminal = new Terminal({
  cursorBlink: true,
  convertEol: true,
  fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, monospace',
  fontSize: 14,
  lineHeight: 1.3,
  scrollback: 10000,
  theme: {
    background: '#11151C',
    foreground: '#E5E9F0',
    cursor: '#F5A623',
    cursorAccent: '#11151C',
    selectionBackground: '#F5A62344',
    black: '#11151C', red: '#FF5C67', green: '#36D399', yellow: '#F5A623',
    blue: '#8994A3', magenta: '#FFD166', cyan: '#FFB84D', white: '#E5E9F0',
    brightBlack: '#8994A3', brightRed: '#FF5C67', brightGreen: '#36D399',
    brightYellow: '#FFD166', brightBlue: '#AAB3C0', brightMagenta: '#FFD166',
    brightCyan: '#FFB84D', brightWhite: '#FFFFFF',
  },
  allowProposedApi: false,
});
// Original Agentic pixel creature: an ember fox/sprite, drawn as coloured
// pixel cells rather than monospaced line art. The frames animate its eyes
// and give it a small idle bob without touching the PTY output.
const mascot = document.createElement('div');
mascot.className = 'agentic-mascot';
mascot.setAttribute('role', 'img');
mascot.setAttribute('aria-label', 'Animated Agentic ember sprite mascot');
mascot.innerHTML = '<div class="mascot-pixels"></div><span class="mascot-wordmark">AGENTIC</span>';
root.querySelector('.terminal-stage')?.append(mascot);
const pixelCanvas = mascot.querySelector<HTMLDivElement>('.mascot-pixels')!;
const spriteFrames = [
  [
    '.....D......D.....',
    '....DDD....DDD....',
    '...DAAAD..DAAAD...',
    '..DAAAAA..AAAAAD..',
    '.DAAGGGGGGGGGGAA.',
    '.DAAGGWWGGWWGGAA.',
    '.DAAGGWWGGWWGGAA.',
    '.DAAGGGGGGGGGGAA.',
    '..DAAGGGGGGGGAA...',
    '...DAAGGGGGAA......',
    '..DAAAGGGGGAAA.....',
    '.DAAAGGGGGGGAAA....',
    '.DAAGGGGGGGGGAA....',
    '..DAAGGGGGGAA......',
    '...DDD....DDD......',
    '..DDDD....DDDD.....',
  ],
  [
    '.....D......D.....',
    '....DDD....DDD....',
    '...DAAAD..DAAAD...',
    '..DAAAAA..AAAAAD..',
    '.DAAGGGGGGGGGGAA.',
    '.DAAGGGGGGGGGGAA.',
    '.DAAGGWWGGWWGGAA.',
    '.DAAGGGGGGGGGGAA.',
    '..DAAGGGGGGGGAA...',
    '...DAAGGGGGAA......',
    '..DAAAGGGGGAAA.....',
    '.DAAAGGGGGGGAAA....',
    '.DAAGGGGGGGGGAA....',
    '..DAAGGGGGGAA......',
    '...DDD....DDD......',
    '..DDDD....DDDD.....',
  ],
];
const pixelColours: Record<string, string> = {
  D: 'pixel-deep', A: 'pixel-amber', G: 'pixel-gold',
  W: 'pixel-light', R: 'pixel-rust',
};
function drawMascot(frame: number): void {
  pixelCanvas.replaceChildren();
  for (const row of spriteFrames[frame]) {
    for (const pixel of row.padEnd(18, '.').slice(0, 18)) {
      const cell = document.createElement('i');
      if (pixel !== '.') cell.className = pixelColours[pixel] ?? '';
      pixelCanvas.append(cell);
    }
  }
}
drawMascot(0);
let mascotFrame = 0;
const mascotMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const mascotTimer = mascotMotion.matches ? undefined : window.setInterval(() => {
  mascotFrame = (mascotFrame + 1) % spriteFrames.length;
  drawMascot(mascotFrame);
  mascot.classList.toggle('mascot-bob');
}, 620);

const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(terminalElement);

const bridge = window.agenticTerminal;
let starting = false;
let disposeData: (() => void) | undefined;
let disposeExit: (() => void) | undefined;

const welcome = [
  '',
  '\x1b[38;2;245;166;35m     _                    _   _      ',
  '    / \\   __ _  ___ _ __ | |_(_) ___ ',
  '   / _ \\ / _` |/ _ \\ \'__| __| |/ __|',
  '  / ___ \\ (_| |  __/ |  | |_| | (__ ',
  ' /_/   \\_\\__, |\\___|_|   \\__|_|\\___|',
  '           |___/                      \x1b[0m',
  '',
  '\x1b[1;38;2;229;233;240m  AGENTIC SYSTEMS\x1b[0m',
  '\x1b[38;2;137;148;163m  Autonomous multi-agent development terminal\x1b[0m',
  '',
  '  \x1b[38;2;245;166;35mhelp\x1b[0m    Show available commands',
  '  \x1b[38;2;245;166;35mstatus\x1b[0m  Show current session status',
  '',
  '\x1b[38;2;52;64;77m  ─────────────────────────────────────────────────────────\x1b[0m',
  '',
].join('\r\n');

function fitTerminal(): void {
  try {
    fit.fit();
    bridge?.resize(terminal.cols, terminal.rows);
  } catch { /* Wait until the window has completed layout. */ }
}

async function startShell(shellId: string): Promise<void> {
  if (!bridge || starting) return;
  starting = true;
  try {
    disposeData?.();
    disposeExit?.();
    bridge.kill();
    fitTerminal();
    // Subscribe before spawning so the shell's first prompt/output cannot be missed.
    disposeData = bridge.onData((data) => terminal.write(data));
    disposeExit = bridge.onExit(({ exitCode }) => {
      terminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Shell exited with code ' + exitCode + '\x1b[0m\r\n');
    });
    await bridge.start(shellId, terminal.cols || 100, terminal.rows || 30);
    terminal.focus();
  } catch (error) {
    terminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Could not start shell: ' + String(error) + '\x1b[0m\r\n');
  } finally {
    starting = false;
  }
}

terminal.onData((data) => bridge?.write(data));
terminal.onResize(({ cols, rows }) => bridge?.resize(cols, rows));

const resizeObserver = new ResizeObserver(() => fitTerminal());
resizeObserver.observe(terminalElement);
window.addEventListener('beforeunload', () => {
  resizeObserver.disconnect();
  if (mascotTimer !== undefined) window.clearInterval(mascotTimer);
  disposeData?.();
  disposeExit?.();
  bridge?.kill();
});

terminal.write(welcome);

if (!bridge) {
  terminal.write('\x1b[38;2;255;92;103m[Agentic] Desktop terminal bridge unavailable. Rebuild the terminal application.\x1b[0m\r\n');
} else {
  void bridge.getShells().then(async (shells) => {
    if (!shells.length) {
      terminal.write('\x1b[38;2;255;92;103m[Agentic] No supported shell was detected on this device.\x1b[0m\r\n');
      return;
    }
    const preferred = shells.find((shell) => shell.id === 'pwsh')
      ?? shells.find((shell) => shell.id === 'powershell')
      ?? shells.find((shell) => shell.id === 'cmd')
      ?? shells[0];
    await startShell(preferred.id);
  }).catch((error) => {
    terminal.write('\x1b[38;2;255;92;103m[Agentic] Shell discovery failed: ' + String(error) + '\x1b[0m\r\n');
  });
}
