import './style.css';
import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';

const root = document.querySelector<HTMLDivElement>('#app');
if (!root) throw new Error('Terminal root element is missing.');

root.innerHTML = `
<main class="terminal-app">
  <aside class="terminal-drawer" id="terminal-drawer" aria-hidden="true">
    <header class="terminal-drawer-bar"><strong>SECOND TERMINAL</strong><span>Independent shell · shared workspace</span>
      <button class="comms-close" id="drawer-close" type="button" aria-label="Close second terminal">×</button></header>
    <div id="drawer-terminal" aria-label="Second independent terminal"></div>
  </aside>
  <section class="terminal-stage"><div id="terminal" aria-label="Primary Agentic terminal"></div></section>
</main>
<div class="terminal-context-menu" id="terminal-context-menu" hidden>
  <button type="button" data-action="copy">Copy selection</button>
  <button type="button" data-action="paste">Paste</button>
</div>`;

const terminalElement = document.querySelector<HTMLDivElement>('#terminal')!;
const drawerElement = document.querySelector<HTMLDivElement>('#drawer-terminal')!;
const drawerShell = document.querySelector<HTMLElement>('#terminal-drawer')!;
const artifactPanel = document.querySelector<HTMLElement>('#artifact-panel')!;
const artifactList = document.querySelector<HTMLElement>('#artifact-list')!;
const artifactPreviewTitle = document.querySelector<HTMLElement>('#artifact-preview-title')!;
const artifactPreview = document.querySelector<HTMLPreElement>('#artifact-preview')!;
const terminal = new Terminal({
  cursorBlink: true,
  convertEol: true,
  fontFamily: '"Cascadia Code", "Cascadia Mono", Consolas, monospace',
  fontSize: 14,
  lineHeight: 1.3,
  scrollback: 10000,
  theme: {
    background: '#11151C',
    foreground: '#F5A623',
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
// Agentic's pixel companion is free-floating and follows the real mouse pointer.
const mascot = document.createElement('div');
mascot.className = 'agentic-mascot';
mascot.setAttribute('role', 'img');
mascot.setAttribute('aria-label', 'Pip, the Agentic pixel companion');
mascot.innerHTML = '<div class="mascot-bubble" hidden></div><div class="mascot-pixels"></div>';
root.querySelector('.terminal-stage')?.append(mascot);
const pixelCanvas = mascot.querySelector<HTMLDivElement>('.mascot-pixels')!;
const bubble = mascot.querySelector<HTMLDivElement>('.mascot-bubble')!;
const eyes = document.createElement('div');
eyes.className = 'mascot-eyes';
eyes.innerHTML = '<i class="mascot-eye"></i><i class="mascot-eye"></i>';
pixelCanvas.append(eyes);
const eyeShapes = Array.from(eyes.querySelectorAll<HTMLElement>('.mascot-eye'));
const spriteFrames = [
  [
    '.....D......D.....','....DDD....DDD....','...DAAAD..DAAAD...',
    '..DAAAAA..AAAAAD..','.DAAGGGGGGGGGGAA.','.DAAGGWWGGWWGGAA.',
    '.DAAGGWWGGWWGGAA.','.DAAGGGGGGGGGGAA.','..DAAGGGGGGGGAA...',
    '...DAAGGGGGAA......','..DAAAGGGGGAAA.....','.DAAAGGGGGGGAAA....',
    '.DAAGGGGGGGGGAA....','..DAAGGGGGGAA......','...DDD....DDD......','..DDDD....DDDD.....',
  ],
  [
    '.....D......D.....','....DDD....DDD....','...DAAAD..DAAAD...',
    '..DAAAAA..AAAAAD..','.DAAGGGGGGGGGGAA.','.DAAGGGGGGGGGGAA.',
    '.DAAGGWWGGWWGGAA.','.DAAGGGGGGGGGGAA.','..DAAGGGGGGGGAA...',
    '...DAAGGGGGAA......','..DAAAGGGGGAAA.....','.DAAAGGGGGGGAAA....',
    '.DAAGGGGGGGGGAA....','..DAAGGGGGGAA......','...DDD....DDD......','..DDDD....DDDD.....',
  ],
];
const pixelColours: Record<string, string> = {
  D: 'pixel-deep', A: 'pixel-amber', G: 'pixel-gold', W: 'pixel-light', R: 'pixel-rust',
};
function drawMascot(frame: number): void {
  pixelCanvas.replaceChildren();
  for (const row of spriteFrames[frame]) {
    for (const pixel of row.padEnd(18, '.').slice(0, 18)) {
      const cell = document.createElement('i');
      if (pixel !== '.' && pixel !== 'W') cell.className = pixelColours[pixel] ?? '';
      pixelCanvas.append(cell);
    }
  }
  // Keep the independent eye overlay above the freshly redrawn sprite pixels.
  pixelCanvas.append(eyes);
}
drawMascot(0);

const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(terminalElement);
const drawerTerminal = new Terminal({cursorBlink:true,convertEol:true,fontFamily:'"Cascadia Code", "Cascadia Mono", Consolas, monospace',fontSize:13,lineHeight:1.3,scrollback:10000,theme:{background:'#11151C',foreground:'#F5A623',cursor:'#F5A623',cursorAccent:'#11151C',selectionBackground:'#F5A62355'}});
const drawerFit = new FitAddon(); drawerTerminal.loadAddon(drawerFit); drawerTerminal.open(drawerElement);

const bridge = window.agenticTerminal;
let knownArtifactPaths = new Set<string>();
let selectedArtifactPath: string | null = null;

function openArtifactPanel(): void {
  artifactPanel.classList.add('is-open');
  artifactPanel.setAttribute('aria-hidden', 'false');
  void refreshArtifacts(false);
}
function closeArtifactPanel(): void {
  artifactPanel.classList.remove('is-open');
  artifactPanel.setAttribute('aria-hidden', 'true');
}
async function refreshArtifacts(notifyNew: boolean): Promise<void> {
  if (!bridge) return;
  try {
    const files = await bridge.listArtifacts();
    const nextPaths = new Set(files.map((file) => file.relativePath));
    if (notifyNew) {
      for (const file of files) {
        if (!knownArtifactPaths.has(file.relativePath)) {
          terminal.writeln('');
          terminal.writeln('\x1b[38;2;66;201;245m[ARTIFACT] Created: ' + file.relativePath + ' · Ctrl+Shift+A to preview\x1b[0m');
        }
      }
    }
    knownArtifactPaths = nextPaths;
    artifactList.replaceChildren();
    if (!files.length) {
      const empty = document.createElement('div');
      empty.className = 'artifact-empty';
      empty.textContent = 'No artifacts yet. Agent-created notes and reports will appear here.';
      artifactList.append(empty);
      selectedArtifactPath = null;
      artifactPreviewTitle.textContent = 'No artifact selected';
      artifactPreview.textContent = 'Artifacts created by agents are stored in .agentic/artifacts/.';
      return;
    }
    for (const file of files) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'artifact-file' + (file.relativePath === selectedArtifactPath ? ' is-selected' : '');
      const name = document.createElement('strong');
      name.textContent = file.relativePath;
      const meta = document.createElement('span');
      meta.textContent = file.size.toLocaleString() + ' bytes';
      button.append(name, meta);
      button.addEventListener('click', () => { void showArtifact(file.relativePath); });
      artifactList.append(button);
    }
    if (selectedArtifactPath && nextPaths.has(selectedArtifactPath)) await showArtifact(selectedArtifactPath);
    else await showArtifact(files[0].relativePath);
  } catch (error) {
    artifactPreview.textContent = 'Could not load artifacts: ' + (error instanceof Error ? error.message : String(error));
  }
}
async function showArtifact(relativePath: string): Promise<void> {
  if (!bridge) return;
  try {
    const content = await bridge.readArtifact(relativePath);
    selectedArtifactPath = relativePath;
    artifactPreviewTitle.textContent = relativePath;
    artifactPreview.textContent = content;
    for (const item of artifactList.querySelectorAll<HTMLButtonElement>('.artifact-file')) {
      item.classList.toggle('is-selected', item.querySelector('strong')?.textContent === relativePath);
    }
  } catch (error) {
    artifactPreviewTitle.textContent = relativePath;
    artifactPreview.textContent = 'Preview unavailable: ' + (error instanceof Error ? error.message : String(error));
  }
}
document.querySelector<HTMLButtonElement>('#artifact-close')?.addEventListener('click', closeArtifactPanel);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && artifactPanel.classList.contains('is-open')) closeArtifactPanel();
});
type AgentActivitySnapshot = {
  pendingApprovals?: Array<{ id: string; summary: string; target?: string; reason?: string; agentName?: string; status: string }>;
  agents?: Array<{ id: string; name: string; role?: string; status: string; assignedModelId?: string | null; inputTokens?: number; outputTokens?: number; executionDurationMs?: number; lastAction?: string; currentTaskId?: string | null }>;
  tasks?: Array<{ id: string; title: string; status: string }>;
  agentLogs?: Array<{ id: string; agentId: string; kind: string; summary: string; content?: string | null }>;
  agentMessages?: Array<{ id: string; fromAgentId: string; kind: string; content: string }>;
};
let activityInitialized = false;
let speechUntil = 0;
let lastAgentSnapshot: AgentActivitySnapshot | null = null;
let speechTimer: number | undefined;
let typingTimer: number | undefined;
let disposeAgentActivity: (() => void) | undefined;
const seenLogIds = new Set<string>();
const seenMessageIds = new Set<string>();
const seenApprovalIds = new Set<string>();

function setBubble(kind: 'thinking' | 'speaking' | 'waiting' | 'hidden', text = ''): void {
  mascot.classList.remove('is-thinking', 'is-speaking', 'is-waiting');
  if (kind === 'hidden') {
    bubble.hidden = true;
    bubble.textContent = '';
    return;
  }
  mascot.classList.add('is-' + kind);
  bubble.hidden = false;
  bubble.textContent = text;
}

function cleanDialogue(value: string): string {
  const clean = value.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean.length > 116 ? clean.slice(0, 113) + '…' : clean;
}

function showAgentDialogue(agentName: string, value: string): void {
  const message = cleanDialogue(value);
  if (!message) return;
  speechUntil = Date.now() + 5200;
  if (speechTimer !== undefined) window.clearTimeout(speechTimer);
  setBubble('speaking', agentName + ': ' + message);
  mascot.classList.add('is-speaking');
  speechTimer = window.setTimeout(() => {
    speechUntil = 0;
    if (lastAgentSnapshot) renderAgentStatus(lastAgentSnapshot);
  }, 5200);
}

function renderAgentStatus(snapshot: AgentActivitySnapshot): void {
  const agents = Array.isArray(snapshot.agents) ? snapshot.agents : [];
  const active = agents.find((agent) =>
    agent.status === 'thinking' || agent.status === 'working' ||
    agent.status === 'researching' || agent.status === 'testing',
  );
  const waiting = agents.find((agent) => agent.status === 'waiting');
  if (Date.now() < speechUntil) return;
  if (active) {
    const task = snapshot.tasks?.find((item) => item.id === active.currentTaskId);
    const label = active.status === 'researching' ? 'Researching…'
      : active.status === 'testing' ? 'Testing…'
      : active.status === 'working' ? 'Working…' : 'Thinking…';
    setBubble('thinking', (active.name || 'Agent') + ' · ' + (task?.title ? cleanDialogue(task.title) : label));
  } else if (waiting) {
    setBubble('waiting', (waiting.name || 'Agent') + ' · Waiting…');
  } else {
    setBubble('hidden');
  }
}

function consumeAgentActivity(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const snapshot = value as AgentActivitySnapshot;
  lastAgentSnapshot = snapshot;
  const agents = Array.isArray(snapshot.agents) ? snapshot.agents : [];
  const byId = new Map(agents.map((agent) => [agent.id, agent.name]));
  const logs = Array.isArray(snapshot.agentLogs) ? snapshot.agentLogs : [];
  const messages = Array.isArray(snapshot.agentMessages) ? snapshot.agentMessages : [];

  const approvals = Array.isArray(snapshot.pendingApprovals) ? snapshot.pendingApprovals : [];
  if (!activityInitialized) {
    for (const log of logs) seenLogIds.add(log.id);
    for (const message of messages) seenMessageIds.add(message.id);
    for (const approval of approvals) seenApprovalIds.add(approval.id);
    activityInitialized = true;
  } else {
    const freshLogs = logs.filter((log) => !seenLogIds.has(log.id));
    const freshMessages = messages.filter((message) => !seenMessageIds.has(message.id));
    const freshApprovals = approvals.filter((approval) => approval.status === 'pending' && !seenApprovalIds.has(approval.id));
    for (const log of logs) seenLogIds.add(log.id);
    for (const message of messages) seenMessageIds.add(message.id);
    for (const approval of approvals) seenApprovalIds.add(approval.id);

    for (const log of freshLogs) {
      const actor = byId.get(log.agentId) ?? 'Agent';
      if (log.summary === 'Context updated from chat') terminal.writeln('\x1b[38;2;245;166;35m↳ Context updated from chat · ' + actor + '\x1b[0m');
      else terminal.writeln('\x1b[38;2;137;148;163m· [' + actor + '] [' + log.kind + '] ' + cleanDialogue(log.summary) + '\x1b[0m');
    }
    for (const approval of freshApprovals) {
      terminal.write('\x07');
      terminal.writeln('\x1b[38;2;245;166;35m[APPROVAL REQUIRED] ' + approval.id + ' · ' + cleanDialogue(approval.summary) + '\x1b[0m');
      terminal.writeln('  Review with /approvals, then use /approve <id> or /deny <id>.');
    }
    for (const message of freshMessages) {
      if (message.kind === 'result' || message.kind === 'answer') {
        terminal.writeln('\x1b[38;2;245;166;35m[' + (byId.get(message.fromAgentId) ?? 'AGENT').toUpperCase() + '] ' + cleanDialogue(message.content) + '\x1b[0m');
      }
    }
    const spokenLog = freshLogs.find((log) => log.kind === 'message' || log.kind === 'output');
    const spokenMessage = freshMessages.find((message) => message.kind === 'answer' || message.kind === 'result' || message.kind === 'finding');
    if (spokenLog) showAgentDialogue(byId.get(spokenLog.agentId) ?? 'Agent', spokenLog.content || spokenLog.summary);
    else if (spokenMessage) showAgentDialogue(byId.get(spokenMessage.fromAgentId) ?? 'Agent', spokenMessage.content);
  }

  renderAgentStatus(snapshot);
}

function updatePipEyes(clientX: number, clientY: number): void {
  const face = pixelCanvas.getBoundingClientRect();
  const eyeCenterX = face.left + face.width * (65.5 / 126);
  const eyeCenterY = face.top + face.height * (42 / 112);
  const dx = clientX - eyeCenterX, dy = clientY - eyeCenterY;
  const length = Math.max(1, Math.hypot(dx, dy));
  const eyeX = Math.max(-2.2, Math.min(2.2, (dx / length) * 2.6));
  const eyeY = Math.max(-1.8, Math.min(1.8, (dy / length) * 2.1));
  for (const eye of eyeShapes) eye.style.transform = `translate(${eyeX}px, ${eyeY}px)`;
}

function setReading(active: boolean): void {
  mascot.classList.toggle('is-reading', active);
  if (typingTimer !== undefined) window.clearTimeout(typingTimer);
  if (active) typingTimer = window.setTimeout(() => setReading(false), 950);
}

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
  '  \x1b[38;2;245;166;35m/help\x1b[0m    Show available commands',
  '  \x1b[38;2;245;166;35m/status\x1b[0m  Show current session status',
  '',
  '\x1b[38;2;52;64;77m  ─────────────────────────────────────────────────────────\x1b[0m',
  '',
].join('\r\n');

function fitTerminal(): void {
  try {
    fit.fit();
    bridge?.resize('main', terminal.cols, terminal.rows);
  } catch { /* Wait until the window has completed layout. */ }
}

async function startShell(shellId: string): Promise<void> {
  if (!bridge || starting) return;
  starting = true;
  try {
    disposeData?.();
    disposeExit?.();
    bridge.kill('main');
    fitTerminal();
    // Subscribe before spawning so the shell's first prompt/output cannot be missed.
    disposeData = bridge.onData('main', (data) => terminal.write(data));
    disposeExit = bridge.onExit('main', ({ exitCode }) => {
      terminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Shell exited with code ' + exitCode + '\x1b[0m\r\n');
    });
    await bridge.start('main', shellId, terminal.cols || 100, terminal.rows || 30);
    terminal.focus();
  } catch (error) {
    terminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Could not start shell: ' + String(error) + '\x1b[0m\r\n');
  } finally {
    starting = false;
  }
}

let slashBuffer: string | null = null;
let commandBusy = false;
function printLine(value = ''): void { terminal.writeln(value); }
function printCommandError(error: unknown): void {
  printLine('\x1b[38;2;255;92;103m[Agentic] ' + (error instanceof Error ? error.message : String(error)) + '\x1b[0m');
}
function currentSnapshot(): AgentActivitySnapshot { return lastAgentSnapshot ?? {}; }
async function runSlashCommand(raw: string): Promise<void> {
  const [command, ...parts] = raw.trim().split(/\s+/);
  const args = parts.join(' ').trim();
  const snapshot = currentSnapshot();
  const agents = Array.isArray(snapshot.agents) ? snapshot.agents : [];
  const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
  try {
    switch ((command || '').toLowerCase()) {
      case '/help':
        printLine('\x1b[38;2;245;166;35mAgentic terminal commands\x1b[0m');
        printLine('  /agents              List agents, roles and live states');
        printLine('  /status              Show task and agent status');
        printLine('  /logs [count]        Show recent agent activity');
        printLine('  /approvals           List pending safety approvals');
        printLine('  /approve <id>        Approve a pending action');
        printLine('  /deny <id>           Deny a pending action');
        printLine('  /pause               Pause dispatch of queued tasks');
        printLine('  /resume              Resume queued-task dispatch');
        printLine('  /stop                Explain current interruption limits');
        printLine('  /inject <message>    Not available until live-turn injection is implemented');
        printLine('  Other input is sent to the real system shell.');
        break;
      case '/agents':
        if (!agents.length) { printLine('No agents are currently registered.'); break; }
        printLine('\x1b[38;2;245;166;35mAGENTS\x1b[0m');
        for (const agent of agents) printLine('  ' + agent.name + ' [' + (agent.role || 'unassigned') + ']  ' + agent.status + (agent.assignedModelId ? ' · model ' + agent.assignedModelId : '') + (agent.lastAction ? ' · ' + agent.lastAction : ''));
        break;
      case '/status': {
        const activeAgents = agents.filter((agent) => !['idle','offline','retiring'].includes(agent.status)).length;
        const activeTasks = tasks.filter((task) => task.status === 'in-progress').length;
        const queuedTasks = tasks.filter((task) => task.status === 'queued').length;
        printLine('\x1b[38;2;245;166;35mSESSION STATUS\x1b[0m');
        printLine('  Agents: ' + activeAgents + ' active / ' + agents.length + ' registered');
        printLine('  Tasks:  ' + activeTasks + ' running · ' + queuedTasks + ' queued · ' + tasks.filter((task) => task.status === 'completed').length + ' completed · ' + tasks.filter((task) => task.status === 'failed').length + ' failed');
        const runtime = await bridge?.request('/api/runtime');
        if (runtime && typeof runtime === 'object') printLine('  Dispatch: ' + ((runtime as { dispatchPaused?: boolean }).dispatchPaused ? 'paused' : 'running'));
        break;
      }
      case '/logs': {
        const count = Math.max(1, Math.min(40, Number(args) || 12));
        const logs = Array.isArray(snapshot.agentLogs) ? snapshot.agentLogs.slice(-count) : [];
        if (!logs.length) { printLine('No agent logs are available yet.'); break; }
        for (const log of logs) printLine('  [' + log.kind + '] ' + log.summary);
        break;
      }
      case '/approvals': {
        const result = await bridge?.request('/api/approvals');
        const approvals = result && typeof result === 'object' && Array.isArray((result as { approvals?: unknown[] }).approvals)
          ? (result as { approvals: Array<{ id: string; summary: string; agentName?: string; target?: string; status: string }> }).approvals : [];
        const pending = approvals.filter((item) => item.status === 'pending');
        if (!pending.length) { printLine('No pending approvals.'); break; }
        printLine('\x1b[38;2;245;166;35mPENDING APPROVALS\x1b[0m');
        for (const item of pending) printLine('  ' + item.id + ' · ' + (item.agentName || 'Agent') + ' · ' + item.summary + (item.target ? ' · ' + item.target : ''));
        printLine('Use /approve <id> or /deny <id>.');
        break;
      }
      case '/approve':
      case '/deny': {
        if (!args) { printLine('Usage: ' + command + ' <approval-id>'); break; }
        const result = await bridge?.request('/api/approvals/' + encodeURIComponent(args) + (command === '/approve' ? '/approve' : '/deny'), 'POST');
        printLine(command === '/approve' ? 'Approval granted: ' + args : 'Approval denied: ' + args);
        if (result && typeof result === 'object' && 'snapshot' in result) consumeAgentActivity((result as { snapshot: unknown }).snapshot);
        break;
      }
      case '/pause':
      case '/resume': {
        const result = await bridge?.request('/api/runtime/' + (command === '/pause' ? 'pause' : 'resume'), 'POST');
        const paused = Boolean(result && typeof result === 'object' && (result as { dispatchPaused?: boolean }).dispatchPaused);
        printLine(paused ? 'Queued-task dispatch paused. Already-running provider calls will finish.' : 'Queued-task dispatch resumed.');
        break;
      }
      case '/stop':
        printLine('Agentic cannot safely interrupt an in-flight provider request yet. Use /pause to prevent new queued tasks from starting.');
        break;
      case '/inject':
        printLine('Live instruction injection is not implemented yet; no message was sent.');
        break;
      default:
        printLine('Unknown Agentic command: ' + command + '. Type /help. Shell commands do not begin with /.');
    }
  } catch (error) { printCommandError(error); }
}
function handleTerminalInput(data: string): void {
  for (const char of data) {
    if (slashBuffer !== null) {
      if (char === '\r' || char === '\n') {
        const command = slashBuffer;
        slashBuffer = null;
        terminal.write('\r\n');
        bridge?.write('main', '\r');
        if (!commandBusy) {
          commandBusy = true;
          void runSlashCommand(command).finally(() => { commandBusy = false; terminal.focus(); });
        } else printLine('[Agentic] Wait for the current Agentic command to finish.');
      } else if (char === '\x03') {
        slashBuffer = null;
        terminal.write('^C\r\n');
        bridge?.write('main', '\r');
      } else if (char === '\x7f' || char === '\b') {
        if (slashBuffer.length > 1) { slashBuffer = slashBuffer.slice(0, -1); terminal.write('\b \b'); }
      } else if (char >= ' ' && char <= '~') {
        slashBuffer += char;
        terminal.write(char);
      }
      continue;
    }
    if (char === '/') { slashBuffer = '/'; terminal.write('/'); continue; }
    bridge?.write('main', char);
    if (/[\x20-\x7E\b\t\r]/.test(char)) setReading(true);
  }
}
const contextMenu = document.querySelector<HTMLDivElement>('#terminal-context-menu')!;
function hideTerminalContextMenu():void{contextMenu.hidden=true;}
let drawerOpen=false,drawerStarted=false,drawerStarting=false,selectedShellId='';
let focusedPane:'main'|'drawer'='main';
let disposeDrawerData:(()=>void)|undefined,disposeDrawerExit:(()=>void)|undefined;
function fitDrawer():void{if(!drawerOpen)return;try{drawerFit.fit();if(drawerStarted)bridge?.resize('drawer',drawerTerminal.cols,drawerTerminal.rows);}catch{/* layout pending */}}
async function startDrawerShell():Promise<void>{
 if(!bridge||drawerStarted||drawerStarting)return;drawerStarting=true;
 try{
  const shells=await bridge.getShells();
  const shell=shells.find(x=>x.id===selectedShellId)??shells.find(x=>x.id==='pwsh')??shells.find(x=>x.id==='powershell')??shells.find(x=>x.id==='cmd')??shells[0];
  if(!shell)throw new Error('No supported shell was detected.');
  fitDrawer();disposeDrawerData=bridge.onData('drawer',data=>drawerTerminal.write(data));
  disposeDrawerExit=bridge.onExit('drawer',({exitCode})=>drawerTerminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Second shell exited with code '+exitCode+'\x1b[0m\r\n'));
  await bridge.start('drawer',shell.id,drawerTerminal.cols||80,drawerTerminal.rows||24);drawerStarted=true;drawerTerminal.focus();focusedPane='drawer';
 }catch(error){drawerTerminal.write('\r\n\x1b[38;2;255;92;103m[Agentic] Could not start second shell: '+String(error)+'\x1b[0m\r\n');}
 finally{drawerStarting=false;}
}
function setDrawerOpen(open:boolean):void{drawerOpen=open;drawerShell.classList.toggle('is-open',open);drawerShell.setAttribute('aria-hidden',String(!open));window.requestAnimationFrame(()=>{fitTerminal();fitDrawer();if(open){if(!drawerStarted)void startDrawerShell();else drawerTerminal.focus();focusedPane='drawer';}else{terminal.focus();focusedPane='main';}});}
function toggleDrawer():void{setDrawerOpen(!drawerOpen);}
document.querySelector('#drawer-close')?.addEventListener('click',()=>setDrawerOpen(false));
function focusOtherPane():void{if(!drawerOpen){setDrawerOpen(true);return;}if(focusedPane==='main'){drawerTerminal.focus();focusedPane='drawer';}else{terminal.focus();focusedPane='main';}}
function pasteIntoActiveTerminal():void{void bridge?.clipboardRead().then(value=>{if(value)bridge?.write(focusedPane,value);});}
function attachPane(instance:Terminal,pane:'main'|'drawer',element:HTMLElement):void{
 element.addEventListener('focusin',()=>{focusedPane=pane;});
 element.addEventListener('contextmenu',event=>{event.preventDefault();contextMenu.style.left=Math.min(event.clientX,window.innerWidth-180)+'px';contextMenu.style.top=Math.min(event.clientY,window.innerHeight-90)+'px';contextMenu.hidden=false;});
 instance.attachCustomKeyEventHandler(event=>{
  if(event.type!=='keydown')return true;const key=event.key.toLowerCase();
  if(event.ctrlKey&&event.shiftKey&&key==='a'){openArtifactPanel();event.preventDefault();event.stopPropagation();return false;}
  if(event.ctrlKey&&event.shiftKey&&key==='c'){if(instance.hasSelection())void bridge?.clipboardWrite(instance.getSelection());else toggleDrawer();event.preventDefault();event.stopPropagation();return false;}
  if(event.ctrlKey&&!event.shiftKey&&key==='b'){toggleDrawer();event.preventDefault();event.stopPropagation();return false;}
  if(event.ctrlKey&&event.shiftKey&&key==='v'){pasteIntoActiveTerminal();event.preventDefault();return false;}
  if(event.ctrlKey&&key==='c'&&instance.hasSelection()){void bridge?.clipboardWrite(instance.getSelection());event.preventDefault();return false;}
  if(event.ctrlKey&&key==='w'&&drawerOpen){focusOtherPane();event.preventDefault();return false;}
  if(event.key==='Tab'&&drawerOpen){focusOtherPane();event.preventDefault();return false;}
  if(event.key==='Escape'&&drawerOpen){setDrawerOpen(false);event.preventDefault();return false;}
  return true;
 });
 instance.onResize(({cols,rows})=>bridge?.resize(pane,cols,rows));
}
attachPane(terminal,'main',terminalElement);attachPane(drawerTerminal,'drawer',drawerElement);
contextMenu.addEventListener('click',event=>{const action=(event.target as HTMLElement).closest<HTMLButtonElement>('button[data-action]')?.dataset.action;if(action==='copy'){const selected=focusedPane==='drawer'?drawerTerminal.getSelection():terminal.getSelection();if(selected)void bridge?.clipboardWrite(selected);}if(action==='paste')pasteIntoActiveTerminal();hideTerminalContextMenu();});
window.addEventListener('pointerdown',event=>{if(!contextMenu.contains(event.target as Node))hideTerminalContextMenu();});
terminal.onData(handleTerminalInput);drawerTerminal.onData(data=>bridge?.write('drawer',data));
const stageElement = terminalElement.parentElement!;
const onPointerMove = (event: PointerEvent) => updatePipEyes(event.clientX, event.clientY);
stageElement.addEventListener('pointermove', onPointerMove);
void bridge?.getAgentActivity().then((snapshot) => { if (snapshot) consumeAgentActivity(snapshot); }).catch(() => {});


disposeAgentActivity = bridge?.onAgentActivity((snapshot) => {
  consumeAgentActivity(snapshot);
});
void refreshArtifacts(false);
const disposeArtifactChanges = bridge?.onArtifactChanged(() => { void refreshArtifacts(true); });

const resizeObserver = new ResizeObserver(() => { fitTerminal(); fitDrawer(); });
resizeObserver.observe(terminalElement); resizeObserver.observe(drawerElement);
window.addEventListener('beforeunload', () => {
  resizeObserver.disconnect();
  stageElement.removeEventListener('pointermove', onPointerMove);
  if (speechTimer !== undefined) window.clearTimeout(speechTimer);
  disposeAgentActivity?.();
  disposeArtifactChanges?.();
  if (typingTimer !== undefined) window.clearTimeout(typingTimer);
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
    await startShell(preferred.id);
  }).catch((error) => {
    terminal.write('\x1b[38;2;255;92;103m[Agentic] Shell discovery failed: ' + String(error) + '\x1b[0m\r\n');
  });
}
