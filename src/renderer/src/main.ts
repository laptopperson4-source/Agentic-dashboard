import './style.css';
import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Terminal root element is missing.');

root.innerHTML = `
<main class="terminal-app">
  <header class="terminal-toolbar">
    <div class="brand"><span class="brand-mark">A</span><div><strong>Agentic</strong><small>TERMINAL</small></div></div>
    <div class="toolbar-center"><span class="live-dot"></span><span id="connection-status">Starting shell…</span></div>
    <div class="toolbar-actions">
      <label class="shell-label" for="shell-select">SHELL</label>
      <select id="shell-select" aria-label="Select shell" disabled></select>
      <button id="restart-shell" title="Restart shell" disabled>↻</button>
      <button id="clear-terminal" title="Clear terminal">Clear</button>
    </div>
  </header>
  <section class="terminal-stage">
    <div id="terminal" aria-label="Interactive terminal"></div>
  </section>
  <footer class="terminal-status">
    <div><span class="status-dot"></span><span id="cwd-label">Connecting to local workspace</span></div>
    <div><span id="shell-label">Agentic Terminal</span><span class="separator">·</span><span id="terminal-size">— × —</span></div>
  </footer>
</main>`;

const terminalElement = document.querySelector<HTMLDivElement>('#terminal')!;
const status = document.querySelector<HTMLSpanElement>('#connection-status')!;
const cwdLabel = document.querySelector<HTMLSpanElement>('#cwd-label')!;
const shellLabel = document.querySelector<HTMLSpanElement>('#shell-label')!;
const shellSelect = document.querySelector<HTMLSelectElement>('#shell-select')!;
const restartButton = document.querySelector<HTMLButtonElement>('#restart-shell')!;
const clearButton = document.querySelector<HTMLButtonElement>('#clear-terminal')!;
const sizeLabel = document.querySelector<HTMLSpanElement>('#terminal-size')!;

const terminal = new Terminal({
  cursorBlink: true,
  convertEol: true,
  fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, monospace',
  fontSize: 14,
  lineHeight: 1.25,
  scrollback: 10000,
  theme: {
    background: '#101116',
    foreground: '#e6e8ef',
    cursor: '#aab2ff',
    cursorAccent: '#101116',
    selectionBackground: '#424b7966',
    black: '#171922', red: '#e06c75', green: '#98c379', yellow: '#e5c07b',
    blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2', white: '#d7dae3',
    brightBlack: '#5c6370', brightRed: '#e06c75', brightGreen: '#98c379',
    brightYellow: '#e5c07b', brightBlue: '#61afef', brightMagenta: '#c678dd',
    brightCyan: '#56b6c2', brightWhite: '#ffffff',
  },
  allowProposedApi: false,
});
const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(terminalElement);

const bridge = window.agenticTerminal;
let selectedShell = '';
let starting = false;
let disposeData: (() => void) | undefined;
let disposeExit: (() => void) | undefined;

function setStatus(message: string, connected = false): void {
  status.textContent = message;
  document.querySelector('.live-dot')?.classList.toggle('connected', connected);
}

function fitTerminal(): void {
  try {
    fit.fit();
    sizeLabel.textContent = terminal.cols + ' × ' + terminal.rows;
    bridge?.resize(terminal.cols, terminal.rows);
  } catch { /* The window may not have completed layout yet. */ }
}

async function startShell(shellId: string): Promise<void> {
  if (!bridge || starting) return;
  starting = true;
  restartButton.disabled = true;
  shellSelect.disabled = true;
  setStatus('Starting ' + shellId + '…');
  try {
    disposeData?.();
    disposeExit?.();
    bridge.kill();
    fitTerminal();
    // Subscribe before spawning so the shell's first prompt/output cannot be missed.
    disposeData = bridge.onData((data) => terminal.write(data));
    disposeExit = bridge.onExit(({ exitCode }) => {
      setStatus('Shell exited · code ' + exitCode);
      restartButton.disabled = false;
    });
    const result = await bridge.start(shellId, terminal.cols || 100, terminal.rows || 30);
    selectedShell = shellId;
    shellLabel.textContent = shellSelect.selectedOptions[0]?.textContent || shellId;
    cwdLabel.textContent = result.cwd;
    setStatus('Shell running', true);
    terminal.focus();
  } catch (error) {
    setStatus('Could not start shell');
    terminal.write('\r\n\x1b[31m[Agentic] ' + String(error) + '\x1b[0m\r\n');
    restartButton.disabled = false;
  } finally {
    starting = false;
    shellSelect.disabled = false;
  }
}

terminal.onData((data) => bridge?.write(data));
terminal.onResize(({ cols, rows }) => {
  sizeLabel.textContent = cols + ' × ' + rows;
  bridge?.resize(cols, rows);
});
clearButton.addEventListener('click', () => terminal.clear());
restartButton.addEventListener('click', () => { if (selectedShell) void startShell(selectedShell); });
shellSelect.addEventListener('change', () => {
  if (shellSelect.value) void startShell(shellSelect.value);
});

const resizeObserver = new ResizeObserver(() => fitTerminal());
resizeObserver.observe(terminalElement);
window.addEventListener('beforeunload', () => {
  resizeObserver.disconnect();
  disposeData?.();
  disposeExit?.();
  bridge?.kill();
});

if (!bridge) {
  setStatus('Desktop bridge unavailable');
  terminal.write('\x1b[31mAgentic Terminal could not connect to its desktop process. Rebuild the terminal application.\x1b[0m\r\n');
} else {
  setStatus('Detecting available shells…');
  void bridge.getShells().then(async (shells) => {
    if (!shells.length) {
      setStatus('No supported shell found');
      terminal.write('\x1b[31mNo supported shell was detected on this device. Install PowerShell, CMD, Bash, or another supported shell.\x1b[0m\r\n');
      return;
    }
    for (const shell of shells) {
      const option = document.createElement('option');
      option.value = shell.id;
      option.textContent = shell.label;
      shellSelect.append(option);
    }
    const preferred = shells.find((shell) => shell.id === 'pwsh')
      ?? shells.find((shell) => shell.id === 'powershell')
      ?? shells.find((shell) => shell.id === 'cmd')
      ?? shells[0];
    shellSelect.value = preferred.id;
    restartButton.disabled = false;
    fitTerminal();
    await startShell(preferred.id);
  }).catch((error) => {
    setStatus('Shell discovery failed');
    terminal.write('\x1b[31m[Agentic] ' + String(error) + '\x1b[0m\r\n');
  });
}
