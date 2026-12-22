import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './style.css';

declare global {
  interface Window { agenticTerminal: import('../../preload/index').AgenticTerminalApi; }
}

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Terminal root element is missing.');
root.innerHTML = `
<main class="app-shell">
  <header class="topbar">
    <div class="brand"><div class="brand-mark">A</div><div><strong>AGENTIC</strong><span>TERMINAL</span></div></div>
    <div class="session-meta"><span class="live-dot"></span><span id="connection-label">Starting session</span><span class="meta-divider"></span><span id="cwd-label">Detecting workspace…</span></div>
    <div class="toolbar"><label class="shell-picker"><span>SHELL</span><select id="shell-select" aria-label="Select shell"></select></label><button id="restart-button" title="Restart shell">↻</button></div>
  </header>
  <section class="terminal-panel"><div class="terminal-caption"><span>LOCAL SESSION</span><span id="shell-caption">INITIALIZING</span></div><div id="terminal" class="terminal-host"></div></section>
  <footer class="statusbar"><span><kbd>Ctrl</kbd> + <kbd>C</kbd> interrupt process</span><span>Real shell · Local execution</span><span id="status-text">Connecting…</span></footer>
</main>`;

const terminalHost = document.querySelector<HTMLDivElement>('#terminal')!;
const shellSelect = document.querySelector<HTMLSelectElement>('#shell-select')!;
const restartButton = document.querySelector<HTMLButtonElement>('#restart-button')!;
const connectionLabel = document.querySelector<HTMLSpanElement>('#connection-label')!;
const cwdLabel = document.querySelector<HTMLSpanElement>('#cwd-label')!;
const shellCaption = document.querySelector<HTMLSpanElement>('#shell-caption')!;
const statusText = document.querySelector<HTMLSpanElement>('#status-text')!;

const terminal = new Terminal({
  cursorBlink: true, fontFamily: '"Cascadia Code", "JetBrains Mono", Consolas, monospace',
  fontSize: 13, lineHeight: 1.35, scrollback: 10000,
  theme: {
    background: '#101116', foreground: '#e6e8ef', cursor: '#8c9bff',
    cursorAccent: '#101116', selectionBackground: '#343a56',
    black: '#171923', red: '#ff6b78', green: '#83d6a5', yellow: '#e9c77b',
    blue: '#8c9bff', magenta: '#c39bff', cyan: '#78c8db', white: '#e6e8ef',
    brightBlack: '#707587', brightRed: '#ff8791', brightGreen: '#9de8b9',
    brightYellow: '#f3d99a', brightBlue: '#a7b2ff', brightMagenta: '#d3b4ff',
    brightCyan: '#94dced', brightWhite: '#ffffff',
  },
});
const fitAddon = new FitAddon();
terminal.loadAddon(fitAddon);
terminal.open(terminalHost);

let activeShell = '';
let stopDataListener: (() => void) | null = null;
let stopExitListener: (() => void) | null = null;

async function startShell(shellId: string): Promise<void> {
  connectionLabel.textContent = 'Starting session';
  statusText.textContent = 'Starting shell…';
  shellCaption.textContent = shellId.toUpperCase();
  terminal.reset();
  stopDataListener?.();
  stopExitListener?.();
  stopDataListener = window.agenticTerminal.onData((data) => terminal.write(data));
  stopExitListener = window.agenticTerminal.onExit(({ exitCode }) => {
    connectionLabel.textContent = 'Shell exited';
    statusText.textContent = 'Exit code ' + exitCode;
  });
  try {
    fitAddon.fit();
    const session = await window.agenticTerminal.start(shellId, terminal.cols, terminal.rows);
    activeShell = shellId;
    connectionLabel.textContent = 'Session active';
    cwdLabel.textContent = session.cwd;
    shellCaption.textContent = shellId.toUpperCase() + ' · CONNECTED';
    statusText.textContent = 'Ready';
    terminal.focus();
  } catch (error) {
    connectionLabel.textContent = 'Unable to start shell';
    statusText.textContent = error instanceof Error ? error.message : String(error);
    terminal.writeln('\r\n\x1b[31mCould not start the selected shell. Check that it is installed and available on PATH.\x1b[0m');
  }
}
async function initialize(): Promise<void> {
  const shells = await window.agenticTerminal.getShells();
  shellSelect.replaceChildren(...shells.map((shell) => {
    const option = document.createElement('option');
    option.value = shell.id; option.textContent = shell.label; return option;
  }));
  if (shells.length === 0) {
    connectionLabel.textContent = 'No supported shell found';
    statusText.textContent = 'Install PowerShell, CMD, Bash, or another supported shell.';
    return;
  }
  const preferred = shells.find((shell) => shell.id === 'pwsh')
    ?? shells.find((shell) => shell.id === 'powershell') ?? shells[0];
  shellSelect.value = preferred.id;
  await startShell(preferred.id);
}
shellSelect.addEventListener('change', () => void startShell(shellSelect.value));
restartButton.addEventListener('click', () => void startShell(activeShell || shellSelect.value));
terminal.onData((data) => window.agenticTerminal.write(data));
window.addEventListener('resize', () => { fitAddon.fit(); window.agenticTerminal.resize(terminal.cols, terminal.rows); });
window.addEventListener('beforeunload', () => window.agenticTerminal.kill());
void initialize();
