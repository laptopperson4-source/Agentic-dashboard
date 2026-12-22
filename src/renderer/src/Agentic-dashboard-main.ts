import './style.css';
import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { runSlashCommand as runSlashCommandImpl } from './terminal-commands.ts';
import { consumeAgentActivity, getLastAgentSnapshot, type AgentActivitySnapshot } from './terminal-activity.ts';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Terminal root element is missing.');

root.innerHTML = `
<main class="terminal-app">
  <aside class="terminal-drawer" id="terminal-drawer" aria-hidden="true">
    <header class="terminal-drawer-bar">
      <strong>SHELL 2</strong>
      <span>Independent shell · shared workspace</span>
      <button class="comms-close" id="drawer-close" type="button" aria-label="Close second terminal">×</button>
    </header>
    <div id="drawer-terminal" aria-label="Second independent terminal"></div>
  </aside>
  <section class="terminal-stage">
    <div id="terminal" aria-label="Primary Agentic terminal"></div>
    <div class="composer" id="composer">
      <div class="composer-border">
        <span class="composer-prefix">&gt;</span>
        <textarea class="composer-input" id="composer-input" rows="1" spellcheck="false" autocomplete="off" placeholder="/help · @team · shell stays focused until you type / or @"></textarea>
      </div>
      <div class="composer-hint">Enter runs Agentic command · Esc returns to shell · Ctrl+Shift+D toggles second shell</div>
    </div>
    <footer class="statusline" id="statusline">
      <span class="accent">agentic</span>
      <span class="sep">·</span>
      <span id="status-runtime">runtime idle</span>
      <span class="sep">·</span>
      <span id="status-agents">0 agents</span>
      <span class="sep">·</span>
      <span id="status-tasks">0 tasks</span>
      <span class="sep">·</span>
      <span id="status-approvals">0 approvals</span>
      <span class="statusline-spacer"></span>
      <span id="status-cwd" class="cyan"></span>
    </footer>
  </section>
</main>
<div class="terminal-context-menu" id="terminal-context-menu" hidden>
  <button type="button" data-action="copy">Copy selection</button>
  <button type="button" data-action="paste">Paste</button>
  <button type="button" data-action="composer">Focus composer</button>
</div>`;

const terminalElement = document.querySelector<HTMLDivElement>('#terminal')!;
const drawerElement = document.querySelector<HTMLDivElement>('#drawer-terminal')!;
const drawerShell = document.querySelector<HTMLElement>('#terminal-drawer')!;
const composerEl = document.querySelector<HTMLDivElement>('#composer')!;
const composerInput = document.querySelector<HTMLTextAreaElement>('#composer-input')!;
const statusRuntime = document.querySelector<HTMLSpanElement>('#status-runtime')!;
const statusAgents = document.querySelector<HTMLSpanElement>('#status-agents')!;
const statusTasks = document.querySelector<HTMLSpanElement>('#status-tasks')!;
const statusApprovals = document.querySelector<HTMLSpanElement>('#status-approvals')!;
const statusCwd = document.querySelector<HTMLSpanElement>('#status-cwd')!;

const theme = {
  background: '#11151C',
  foreground: '#F5A623',
  cursor: '#F5A623',
  cursorAccent: '#11151C',
  selectionBackground: '#F5A62344',
  black: '#11151C', red: '#FF5C67', green: '#36D399', yellow: '#F5A623',
  blue: '#8994A3', magenta: '#FFD166', cyan: '#42C9F5', white: '#E5E9F0',
  brightBlack: '#8994A3', brightRed: '#FF5C67', brightGreen: '#36D399',
  brightYellow: '#FFD166', brightBlue: '#AAB3C0', brightMagenta: '#FFD166',
  brightCyan: '#42C9F5', brightWhite: '#FFFFFF',
};

const terminal = new Terminal({
  cursorBlink: true,
  convertEol: true,
  fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, monospace',
  fontSize: 14,
  lineHeight: 1.3,
  scrollback: 10000,
  theme,
  allowProposedApi: false,
});
const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(terminalElement);

const drawerTerminal = new Terminal({
  cursorBlink: true,
  convertEol: true,
  fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, monospace',
  fontSize: 13,
  lineHeight: 1.3,
  scrollback: 10000,
  theme: { ...theme, selectionBackground: '#F5A62355' },
});
const drawerFit = new FitAddon();
drawerTerminal.loadAddon(drawerFit);
drawerTerminal.open(drawerElement);

const bridge = window.agenticTerminal;
if (bridge) terminal.loadAddon(new WebLinksAddon((_event, uri) => { void bridge.openExternal(uri); }));

/* ── Thinking spinner (Claude-style frames, amber brand) ── */
const SPINNER_FRAMES = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'];
const THINKING_VERBS = [
  'Percolating', 'Ruminating', 'Orchestrating', 'Synthesizing', 'Delegating',
  'Cogitating', 'Planning', 'Reviewing', 'Tracing', 'Moonwalking',
  'Shenaniganing', 'Compiling thoughts', 'Aligning agents', 'Weaving context',
];
let spinnerTimer: number | undefined;
let spinnerFrame = 0;
let spinnerActive = false;

function randomVerb(): string {
  return THINKING_VERBS[Math.floor(Math.random() * THINKING_VERBS.length)]!;
}

function startThinking(label?: string): void {
  stopThinking();
  spinnerActive = true;
  spinnerFrame = 0;
  const verb = label || randomVerb();
  spinnerTimer = window.setInterval(() => {
    if (!spinnerActive) return;
    const glyph = SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length]!;
    spinnerFrame += 1;
    // Rewrite last line region is hard in xterm; print a live status tick sparingly via statusline instead.
    statusRuntime.textContent = glyph + ' ' + verb + '…';
    statusRuntime.className = 'warn';
  }, 120);
}

function stopThinking(): void {
  spinnerActive = false;
  if (spinnerTimer !== undefined) {
    window.clearInterval(spinnerTimer);
    spinnerTimer = undefined;
  }
}

function updateStatusline(snapshot: AgentActivitySnapshot | null): void {
  const agents = Array.isArray(snapshot?.agents) ? snapshot!.agents! : [];
  const tasks = Array.isArray(snapshot?.tasks) ? snapshot!.tasks! : [];
  const approvals = Array.isArray(snapshot?.pendingApprovals)
    ? snapshot!.pendingApprovals!.filter((a) => a.status === 'pending')
    : [];
  const activeAgents = agents.filter((a) => a.status === 'busy' || a.status === 'running' || a.status === 'working');
  const runningTasks = tasks.filter((t) => t.status === 'running' || t.status === 'in_progress' || t.status === 'queued');

  if (!spinnerActive) {
    if (activeAgents.length || runningTasks.length) {
      statusRuntime.textContent = 'runtime active';
      statusRuntime.className = 'ok';
    } else {
      statusRuntime.textContent = 'runtime idle';
      statusRuntime.className = '';
    }
  }

  statusAgents.textContent = agents.length + ' agent' + (agents.length === 1 ? '' : 's')
    + (activeAgents.length ? ' · ' + activeAgents.length + ' active' : '');
  statusAgents.className = activeAgents.length ? 'cyan' : '';

  statusTasks.textContent = tasks.length + ' task' + (tasks.length === 1 ? '' : 's')
    + (runningTasks.length ? ' · ' + runningTasks.length + ' live' : '');
  statusTasks.className = runningTasks.length ? 'warn' : '';

  statusApprovals.textContent = approvals.length + ' approval' + (approvals.length === 1 ? '' : 's');
  statusApprovals.className = approvals.length ? 'warn' : '';

  if (activeAgents.length || runningTasks.length) {
    if (!spinnerActive) startThinking();
  } else {
    stopThinking();
  }
}



function currentSnapshot(): AgentActivitySnapshot { return getLastAgentSnapshot() ?? {}; }

let starting = false;
let mainShellId = '';
let disposeData: (() => void) | undefined;
let disposeExit: (() => void) | undefined;
let currentCwd = '';

const welcome = [
  '',
  '\x1b[1;38;2;245;166;35m  AGENTIC\x1b[0m \x1b[38;2;137;148;163m· multi-agent terminal\x1b[0m',
  '\x1b[38;2;137;148;163m  Type in the shell as usual. Use the dashed box below for /commands and @agents.\x1b[0m',
  '\x1b[38;2;245;166;35m  /help\x1b[0m  commands   \x1b[38;2;245;166;35m/status\x1b[0m  session   \x1b[38;2;66;201;245mCtrl+Shift+D\x1b[0m  second shell',
  '\x1b[38;2;52;64;77m  ─────────────────────────────────────────────────────\x1b[0m',
  '',
].join('\r\n');

function fitTerminal(): void {
  try {
    fit.fit();
    bridge?.resize('main', terminal.cols, terminal.rows);
  } catch { /* layout pending */ }
}

async function startShell(shellId: string): Promise<void> {
  if (!bridge || starting) return;
  mainShellId = shellId;
  starting = true;
  try {
    disposeData?.();
    disposeExit?.();
    bridge.kill('main');
    fitTerminal();
    disposeData = bridge.onData('main', (data) => terminal.write(data));
    disposeExit = bridge.onExit('main', ({ exitCode }) => {
      terminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Shell exited with code ' + exitCode + '\x1b[0m\r\n');
    });
    const started = await bridge.start('main', shellId, terminal.cols || 100, terminal.rows || 30);
    currentCwd = started?.cwd || '';
    if (currentCwd) statusCwd.textContent = currentCwd.replace(/\\/g, '/');
    terminal.focus();
  } catch (error) {
    terminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Could not start shell: ' + String(error) + '\x1b[0m\r\n');
  } finally {
    starting = false;
  }
}

let setupCompletionTimer: number | undefined;

function registerDashboardSetupLink(dashboardUrl: string): void {
  if (!bridge) return;
  terminal.registerLinkProvider({
    provideLinks(y, callback) {
      const line = terminal.buffer.active.getLine(y - 1);
      const value = line?.translateToString(true) ?? '';
      const label = 'Setup your dashboard';
      const start = value.indexOf(label);
      if (start < 0) {
        callback(undefined);
        return;
      }
      callback([{
        range: { start: { x: start + 1, y }, end: { x: start + label.length, y } },
        text: label,
        activate: () => { void bridge.openExternal(dashboardUrl); },
      }]);
    },
  });
}

async function showDashboardSetupIfNeeded(): Promise<void> {
  if (!bridge) return;
  try {
    const initial = await bridge.request('/api/state') as { onboardingCompleted?: boolean };
    if (initial?.onboardingCompleted === true) return;
    terminal.writeln('');
    terminal.writeln('  \x1b[38;2;245;166;35mComplete your Agentic setup to get started.\x1b[0m');
    terminal.writeln('  \x1b[1;38;2;245;166;35mSetup your dashboard\x1b[0m');
    terminal.writeln('');
    setupCompletionTimer = window.setInterval(async () => {
      try {
        const latest = await bridge.request('/api/state') as { onboardingCompleted?: boolean };
        if (latest?.onboardingCompleted === true && setupCompletionTimer !== undefined) {
          window.clearInterval(setupCompletionTimer);
          setupCompletionTimer = undefined;
          terminal.writeln('');
          terminal.writeln('  \x1b[38;2;54;211;153mAgentic setup completed. You can now use the terminal.\x1b[0m');
          terminal.writeln('');
        }
      } catch { /* keep prompt */ }
    }, 2000);
  } catch {
    terminal.writeln('');
    terminal.writeln('\x1b[38;2;137;148;163m[Agentic] Could not verify setup status. Open the dashboard to check setup.\x1b[0m');
    terminal.writeln('');
  }
}

let commandBusy = false;
function printLine(value = ''): void { terminal.writeln(value); }
function safeTerminalLine(value: string): string {
  return value
    .replace(/\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\))/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}
function printCommandError(error: unknown): void {
  printLine('\x1b[38;2;255;92;103m[Agentic] ' + safeTerminalLine(error instanceof Error ? error.message : String(error)) + '\x1b[0m');
}


async function runSlashCommand(raw: string): Promise<void> {
  await runSlashCommandImpl(raw, {
    bridge,
    printLine,
    printCommandError,
    currentSnapshot,
    startShell,
    getMainShellId: () => mainShellId,
  });
}

/* ── Composer (Claude dashed input) ── */
function focusComposer(seed = ''): void {
  composerEl.classList.add('is-focused');
  if (seed && !composerInput.value) composerInput.value = seed;
  composerInput.focus();
  autoSizeComposer();
}
function blurComposerToShell(): void {
  composerEl.classList.remove('is-focused');
  terminal.focus();
}
function autoSizeComposer(): void {
  composerInput.style.height = 'auto';
  composerInput.style.height = Math.min(composerInput.scrollHeight, 140) + 'px';
}
composerInput.addEventListener('input', autoSizeComposer);
composerInput.addEventListener('focus', () => composerEl.classList.add('is-focused'));
composerInput.addEventListener('blur', () => composerEl.classList.remove('is-focused'));
composerInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    composerInput.value = '';
    autoSizeComposer();
    blurComposerToShell();
    return;
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    const raw = composerInput.value.trim();
    if (!raw) return;
    composerInput.value = '';
    autoSizeComposer();
    printLine('\x1b[38;2;245;166;35m>\x1b[0m ' + raw);
    if (!commandBusy) {
      commandBusy = true;
      void runSlashCommand(raw).finally(() => { commandBusy = false; terminal.focus(); });
    }
  }
});

/* ── Shell input: / or @ hops to composer ── */
function handleTerminalInput(data: string): void {
  for (const char of data) {
    if (char === '/' || char === '@') {
      focusComposer(char);
      continue;
    }
    bridge?.write('main', char);
  }
}

const contextMenu = document.querySelector<HTMLDivElement>('#terminal-context-menu')!;
let drawerOpen = false;
let drawerStarted = false;
let drawerStarting = false;
let selectedShellId = '';
let focusedPane: 'main' | 'drawer' = 'main';
let disposeDrawerData: (() => void) | undefined;
let disposeDrawerExit: (() => void) | undefined;

function fitDrawer(): void {
  if (!drawerOpen) return;
  try {
    drawerFit.fit();
    if (drawerStarted) bridge?.resize('drawer', drawerTerminal.cols, drawerTerminal.rows);
  } catch { /* layout pending */ }
}

async function startDrawerShell(): Promise<void> {
  if (!bridge || drawerStarted || drawerStarting) return;
  drawerStarting = true;
  try {
    const shells = await bridge.getShells();
    const shell = shells.find((x) => x.id === selectedShellId)
      || shells.find((x) => x.id === 'pwsh')
      || shells.find((x) => x.id === 'powershell')
      || shells.find((x) => x.id === 'cmd')
      || shells[0];
    if (!shell) throw new Error('No shell available for the second terminal.');
    fitDrawer();
    disposeDrawerData = bridge.onData('drawer', (data) => drawerTerminal.write(data));
    disposeDrawerExit = bridge.onExit('drawer', ({ exitCode }) => {
      drawerTerminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Second shell exited with code ' + exitCode + '\x1b[0m\r\n');
    });
    await bridge.start('drawer', shell.id, drawerTerminal.cols || 80, drawerTerminal.rows || 24);
    drawerStarted = true;
    drawerTerminal.focus();
    focusedPane = 'drawer';
  } catch (error) {
    drawerTerminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Could not start second shell: ' + String(error) + '\x1b[0m\r\n');
  } finally {
    drawerStarting = false;
  }
}

function setDrawerOpen(open: boolean): void {
  drawerOpen = open;
  drawerShell.classList.toggle('is-open', open);
  drawerShell.setAttribute('aria-hidden', String(!open));
  window.requestAnimationFrame(() => {
    fitTerminal();
    fitDrawer();
    if (open) {
      if (!drawerStarted) void startDrawerShell();
      else { drawerTerminal.focus(); focusedPane = 'drawer'; }
    } else {
      terminal.focus();
      focusedPane = 'main';
    }
  });
}
function toggleDrawer(): void { setDrawerOpen(!drawerOpen); }
document.querySelector('#drawer-close')?.addEventListener('click', () => setDrawerOpen(false));

function focusOtherPane(): void {
  if (!drawerOpen) { setDrawerOpen(true); return; }
  if (focusedPane === 'main') { drawerTerminal.focus(); focusedPane = 'drawer'; }
  else { terminal.focus(); focusedPane = 'main'; }
}

function hideTerminalContextMenu(): void { contextMenu.hidden = true; }
function showTerminalContextMenu(x: number, y: number): void {
  contextMenu.hidden = false;
  contextMenu.style.left = Math.min(x, window.innerWidth - 160) + 'px';
  contextMenu.style.top = Math.min(y, window.innerHeight - 100) + 'px';
}
async function pasteIntoActiveTerminal(): Promise<void> {
  const text = await bridge?.clipboardRead();
  if (!text) return;
  if (document.activeElement === composerInput) {
    const start = composerInput.selectionStart;
    const end = composerInput.selectionEnd;
    composerInput.value = composerInput.value.slice(0, start) + text + composerInput.value.slice(end);
    composerInput.selectionStart = composerInput.selectionEnd = start + text.length;
    autoSizeComposer();
    return;
  }
  if (focusedPane === 'drawer') bridge?.write('drawer', text);
  else bridge?.write('main', text);
}

function attachPane(instance: Terminal, pane: 'main' | 'drawer', element: HTMLElement): void {
  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    focusedPane = pane;
    showTerminalContextMenu(event.clientX, event.clientY);
  });
  instance.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown') return true;
    const key = event.key.toLowerCase();
    if (event.ctrlKey && event.shiftKey && key === 'd') { toggleDrawer(); event.preventDefault(); return false; }
    if (event.ctrlKey && event.shiftKey && key === 'c') {
      const selected = pane === 'drawer' ? drawerTerminal.getSelection() : terminal.getSelection();
      if (selected) void bridge?.clipboardWrite(selected);
      event.preventDefault();
      return false;
    }
    if (event.ctrlKey && event.shiftKey && key === 'v') { void pasteIntoActiveTerminal(); event.preventDefault(); return false; }
    if (event.ctrlKey && key === 'w' && drawerOpen) { focusOtherPane(); event.preventDefault(); return false; }
    if (event.key === 'Tab' && drawerOpen && event.altKey) { focusOtherPane(); event.preventDefault(); return false; }
    if (event.key === 'Escape' && drawerOpen && pane === 'drawer') { setDrawerOpen(false); event.preventDefault(); return false; }
    return true;
  });
  instance.onResize(({ cols, rows }) => bridge?.resize(pane, cols, rows));
}
attachPane(terminal, 'main', terminalElement);
attachPane(drawerTerminal, 'drawer', drawerElement);

contextMenu.addEventListener('click', (event) => {
  const action = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]')?.dataset.action;
  if (action === 'copy') {
    const selected = focusedPane === 'drawer' ? drawerTerminal.getSelection() : terminal.getSelection();
    if (selected) void bridge?.clipboardWrite(selected);
  }
  if (action === 'paste') void pasteIntoActiveTerminal();
  if (action === 'composer') focusComposer();
  hideTerminalContextMenu();
});
window.addEventListener('pointerdown', (event) => {
  if (!contextMenu.contains(event.target as Node)) hideTerminalContextMenu();
});

terminal.onData(handleTerminalInput);
drawerTerminal.onData((data) => bridge?.write('drawer', data));

void bridge?.getAgentActivity().then((snapshot) => {
  if (snapshot) consumeAgentActivity(snapshot, terminal, updateStatusline);
}).catch(() => {});

let disposeAgentActivity: (() => void) | undefined = bridge?.onAgentActivity((snapshot) => {
  consumeAgentActivity(snapshot, terminal, updateStatusline);
});

const resizeObserver = new ResizeObserver(() => { fitTerminal(); fitDrawer(); });
resizeObserver.observe(terminalElement);
resizeObserver.observe(drawerElement);
window.addEventListener('beforeunload', () => {
  resizeObserver.disconnect();
  stopThinking();
  if (setupCompletionTimer !== undefined) window.clearInterval(setupCompletionTimer);
  disposeAgentActivity?.();
  disposeData?.();
  disposeExit?.();
  disposeDrawerData?.();
  disposeDrawerExit?.();
  bridge?.kill('main');
  bridge?.kill('drawer');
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
    selectedShellId = preferred.id;
    const dashboardUrl = await bridge.getDashboardUrl();
    registerDashboardSetupLink(dashboardUrl);
    await startShell(preferred.id);
    await showDashboardSetupIfNeeded();
  }).catch((error) => {
    terminal.write('\x1b[38;2;255;92;103m[Agentic] Shell discovery failed: ' + String(error) + '\x1b[0m\r\n');
  });
}
