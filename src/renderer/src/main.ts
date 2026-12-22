import './style.css';
import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';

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
const fit = new FitAddon();
terminal.loadAddon(fit);
terminal.open(terminalElement);
const drawerTerminal = new Terminal({cursorBlink:true,convertEol:true,fontFamily:'"Cascadia Code", "Cascadia Mono", Consolas, monospace',fontSize:13,lineHeight:1.3,scrollback:10000,theme:{background:'#11151C',foreground:'#F5A623',cursor:'#F5A623',cursorAccent:'#11151C',selectionBackground:'#F5A62355'}});
const drawerFit = new FitAddon(); drawerTerminal.loadAddon(drawerFit); drawerTerminal.open(drawerElement);

const bridge = window.agenticTerminal;
if (bridge) terminal.loadAddon(new WebLinksAddon((_event, uri) => { void bridge.openExternal(uri); }));
type AgentActivitySnapshot = {
  pendingApprovals?: Array<{ id: string; summary: string; target?: string; reason?: string; agentName?: string; status: string }>;
  agents?: Array<{ id: string; name: string; role?: string; status: string; assignedModelId?: string | null; inputTokens?: number; outputTokens?: number; executionDurationMs?: number; lastAction?: string; currentTaskId?: string | null }>;
  tasks?: Array<{ id: string; title: string; status: string }>;
  agentLogs?: Array<{ id: string; agentId: string; kind: string; summary: string; content?: string | null; metadata?: Record<string, string | number | boolean | null> | null }>;
  agentMessages?: Array<{ id: string; fromAgentId: string; kind: string; content: string }>;
};
let activityInitialized = false;
let lastAgentSnapshot: AgentActivitySnapshot | null = null;
let disposeAgentActivity: (() => void) | undefined;
const seenLogIds = new Set<string>();
const seenMessageIds = new Set<string>();
const seenApprovalIds = new Set<string>();

function cleanDialogue(value: string): string {
  const clean = value.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean.length > 116 ? clean.slice(0, 113) + '…' : clean;
}

function consumeAgentActivity(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const snapshot = value as AgentActivitySnapshot;
  lastAgentSnapshot = snapshot;
  const agents = Array.isArray(snapshot.agents) ? snapshot.agents : [];
  const byId = new Map(agents.map((agent) => [agent.id, agent.name]));
  const byAgentId = new Map(agents.map((agent) => [agent.id, agent]));
  const logs = Array.isArray(snapshot.agentLogs) ? snapshot.agentLogs : [];
  const messages = Array.isArray(snapshot.agentMessages) ? snapshot.agentMessages : [];
  const approvals = Array.isArray(snapshot.pendingApprovals) ? snapshot.pendingApprovals : [];
  if (!activityInitialized) {
    for (const log of logs) seenLogIds.add(log.id);
    for (const message of messages) seenMessageIds.add(message.id);
    for (const approval of approvals) seenApprovalIds.add(approval.id);
    activityInitialized = true;
    return;
  }
  const freshLogs = logs.filter((log) => !seenLogIds.has(log.id));
  const freshMessages = messages.filter((message) => !seenMessageIds.has(message.id));
  const freshApprovals = approvals.filter((approval) => approval.status === 'pending' && !seenApprovalIds.has(approval.id));
  for (const log of logs) seenLogIds.add(log.id);
  for (const message of messages) seenMessageIds.add(message.id);
  for (const approval of approvals) seenApprovalIds.add(approval.id);
  for (const log of freshLogs) {
    const agent = byAgentId.get(log.agentId);
    const actor = agent?.name ?? 'Agent';
    const model = agent?.assignedModelId ? ' · model ' + agent.assignedModelId : '';
    const elapsed = agent?.executionDurationMs ? ' · ' + agent.executionDurationMs + ' ms' : '';
    if (log.summary === 'Context updated from chat') terminal.writeln('\x1b[38;2;245;166;35m↳ Context updated from chat · ' + actor + '\x1b[0m');
    else {
      const kind = log.kind === 'thought' ? 'progress' : log.kind;
      terminal.writeln('\x1b[38;2;137;148;163m· [' + actor + model + elapsed + '] [' + kind + '] ' + cleanDialogue(log.summary) + '\x1b[0m');
      if (log.content && ['tool','output','error'].includes(log.kind)) terminal.writeln('\x1b[38;2;137;148;163m  ' + cleanDialogue(log.content) + '\x1b[0m');
      if (log.metadata) terminal.writeln('\x1b[38;2;137;148;163m  ' + Object.entries(log.metadata).map(([key,value]) => key + '=' + String(value)).join(' · ') + '\x1b[0m');
    }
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
      } catch {
        // Keep the setup prompt available while the dashboard API is temporarily unreachable.
      }
    }, 2000);
  } catch (error) {
    terminal.writeln('');
    terminal.writeln('\x1b[38;2;137;148;163m[Agentic] Could not verify setup status. Open the dashboard to check setup.\x1b[0m');
    terminal.writeln('');
  }
}

let slashBuffer: string | null = null;
let chatBuffer: string | null = null;
let commandBusy = false;
function printLine(value = ''): void { terminal.writeln(value); }
function printCommandError(error: unknown): void {
  printLine('\x1b[38;2;255;92;103m[Agentic] ' + (error instanceof Error ? error.message : String(error)) + '\x1b[0m');
}
function currentSnapshot(): AgentActivitySnapshot { return lastAgentSnapshot ?? {}; }
async function runTerminalChat(raw: string): Promise<void> {
  const match = /^@([^\s]+)\s+([\s\S]+)$/.exec(raw.trim());
  if (!match) { printLine('Usage: @team <message> or @<agent-id|role> <message>'); return; }
  const [, target, message] = match;
  try {
    const result = await bridge?.request('/api/terminal/chat', 'POST', { target, message }) as {
      ok?: boolean; error?: string;
      replies?: Array<{ agentName: string; role: string; modelId: string; answer: string; latencyMs: number }>;
      failures?: Array<{ agentName: string; error: string }>;
    };
    if (!result?.ok) printLine('\x1b[38;2;255;92;103m[Agentic] ' + (result?.error || 'No agent returned a response.') + '\x1b[0m');
    for (const reply of result?.replies ?? []) {
      printLine('');
      printLine('\x1b[1;38;2;245;166;35m[' + reply.agentName + ' · ' + reply.role + ']\x1b[0m');
      printLine('\x1b[38;2;137;148;163mModel: ' + reply.modelId + ' · ' + reply.latencyMs + ' ms\x1b[0m');
      for (const line of reply.answer.split(/\r?\n/)) printLine(line);
    }
    for (const failure of result?.failures ?? []) printLine('\x1b[38;2;255;92;103m[' + failure.agentName + '] ' + failure.error + '\x1b[0m');
    printLine('');
  } catch (error) { printCommandError(error); }
}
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
        printLine('  @team <message>       Ask all configured agents');
        printLine('  @<agent-id> <message> Talk directly to one agent');
        printLine('  @<role> <message>     Address an agent by role');
        printLine('  /agents               List agents, roles, models and states');
        printLine('  /history <agent-id>   Show saved direct conversation history');
        printLine('  /status               Show task and agent status');
        printLine('  /logs [count]         Show recent execution trace');
        printLine('  /approvals            List pending safety approvals');
        printLine('  /approve <id>         Approve a pending action');
        printLine('  /deny <id>            Deny a pending action');
        printLine('  /pause                Pause dispatch of queued tasks');
        printLine('  /resume               Resume queued-task dispatch');
        printLine('  /inject <agent-id> <message> Queue a directive for an active agent');
        printLine('  /cancel <task-id>      Cancel a task that is still queued');
        printLine('  /artifacts [folder]    Browse .agentic/artifacts');
        printLine('  /preview <file>        Preview an artifact file');
        printLine('  Other input is sent to the real system shell.');
        break;
      case '/history': {
        if (!args) { printLine('Usage: /history <agent-id>'); break; }
        const result = await bridge?.request('/api/terminal/chat/' + encodeURIComponent(args)) as { messages?: Array<{ role: string; content: string; createdAt: string }> };
        const messages = result?.messages ?? [];
        if (!messages.length) { printLine('No saved terminal conversation for ' + args + '.'); break; }
        printLine('\x1b[38;2;245;166;35mSAVED CONVERSATION · ' + args + '\x1b[0m');
        for (const item of messages) {
          const label = item.role === 'user' ? 'YOU' : 'AGENT';
          printLine('[' + new Date(item.createdAt).toLocaleString() + '] ' + label + ': ' + item.content);
        }
        break;
      }
      case '/agents':
        if (!agents.length) { printLine('No agents are currently registered.'); break; }
        printLine('\x1b[38;2;245;166;35mAGENTS\x1b[0m');
        for (const agent of agents) printLine('  ' + agent.name + ' (' + agent.id + ') [' + (agent.role || 'unassigned') + ']  ' + agent.status + (agent.assignedModelId ? ' · model ' + agent.assignedModelId : ' · no model') + ' · ' + (agent.executionDurationMs || 0) + ' ms' + (agent.lastAction ? ' · ' + agent.lastAction : ''));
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
        const logs = Array.isArray(snapshot.agentLogs) ? snapshot.agentLogs.slice(0, count).reverse() : [];
        if (!logs.length) { printLine('No agent logs are available yet.'); break; }
        for (const log of logs) {
          const agent = agents.find((item) => item.id === log.agentId);
          printLine('  [' + (agent?.name || log.agentId) + '] [' + log.kind + '] ' + log.summary);
          if (log.content && ['tool','output','error'].includes(log.kind)) printLine('    ' + log.content.replace(/\s+/g, ' ').slice(0, 700));
          if (log.metadata) printLine('    ' + Object.entries(log.metadata).map(([key,value]) => key + '=' + String(value)).join(' · '));
        }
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
        if (!result || typeof result !== 'object' || !('dispatchPaused' in result)) throw new Error('Runtime did not confirm the requested control state.');
        const paused = Boolean((result as { dispatchPaused: boolean }).dispatchPaused);
        if (paused !== (command === '/pause')) throw new Error('Runtime returned an unexpected dispatch state.');
        printLine(paused ? 'Queued-task dispatch paused. Running provider calls continue.' : 'Queued-task dispatch resumed.');
        break;
      }
      case '/inject': {
        const match = /^([^\s]+)\s+([\s\S]+)$/.exec(args);
        if (!match) { printLine('Usage: /inject <agent-id> <message>'); break; }
        const result = await bridge?.request('/api/terminal/comms', 'POST', { agentId: match[1], message: match[2] }) as { queued?: boolean; message?: string; agentName?: string };
        printLine(result?.queued ? 'Directive queued for ' + (result.agentName || match[1]) + ' at its next model-turn boundary.' : 'Directive not queued: ' + (result?.message || 'Runtime declined the directive.'));
        break;
      }
      case '/artifacts': {
        const relative = args ? args.replace(/\\/g, '/') : '';
        const path = '.agentic/artifacts' + (relative ? '/' + relative.replace(/^\/+/, '') : '');
        const result = await bridge?.request('/api/terminal/artifacts?path=' + encodeURIComponent(path)) as { path?: string; entries?: Array<{ name: string; path: string; type: string; size: number | null }> };
        printLine('\x1b[38;2;245;166;35mARTIFACTS · ' + (result?.path || path) + '\x1b[0m');
        if (!result?.entries?.length) printLine('  No artifacts in this folder.');
        for (const entry of result?.entries ?? []) printLine('  ' + (entry.type === 'directory' ? '[DIR] ' : '[FILE] ') + entry.path + (entry.size === null ? '' : ' · ' + entry.size + ' bytes'));
        printLine('Use /artifacts <subfolder> or /preview <relative-file-path>.');
        break;
      }
      case '/preview': {
        if (!args) { printLine('Usage: /preview <path-inside-.agentic/artifacts>'); break; }
        const path = args.startsWith('.agentic/artifacts/') ? args : '.agentic/artifacts/' + args.replace(/^\/+/, '');
        const result = await bridge?.request('/api/terminal/artifacts/read', 'POST', { path }) as { path?: string; content?: string; size?: number };
        printLine('\x1b[38;2;245;166;35mPREVIEW · ' + (result?.path || path) + ' · ' + (result?.size ?? 0) + ' bytes\x1b[0m');
        const content = result?.content ?? '';
        const extension = path.split('.').pop()?.toLowerCase();
        if (extension === 'md' || extension === 'markdown') {
          for (const line of content.split(/\r?\n/)) printLine(line);
        } else if (extension === 'mmd' || extension === 'mermaid') {
          printLine('[Mermaid source]');
          for (const line of content.split(/\r?\n/)) printLine(line);
        } else {
          for (const line of content.split(/\r?\n/)) printLine(line);
        }
        break;
      }
      case '/cancel':
      case '/stop': {
        if (!args) { printLine('Usage: /cancel <queued-task-id>. Running tasks are not force-stopped.'); break; }
        const result = await bridge?.request('/api/terminal/cancel', 'POST', { taskId: args }) as { cancelled?: boolean; state?: string; message?: string; error?: string };
        if (result?.cancelled) printLine('Runtime confirmed cancellation of queued task ' + args + '.');
        else printLine('No cancellation reported: ' + (result?.message || result?.error || 'Runtime did not confirm the request.'));
        break;
      }
      default:
        printLine('Unknown Agentic command: ' + command + '. Type /help. Shell commands do not begin with /.');
    }
  } catch (error) { printCommandError(error); }
}
function handleTerminalInput(data: string): void {
  for (const char of data) {
    const buffer = slashBuffer !== null ? slashBuffer : chatBuffer;
    if (buffer !== null) {
      if (char === '\r' || char === '\n') {
        const value = buffer;
        const isSlash = slashBuffer !== null;
        slashBuffer = null; chatBuffer = null;
        terminal.write('\r\n');
        bridge?.write('main', '\r');
        if (!commandBusy) {
          commandBusy = true;
          const action = isSlash ? runSlashCommand(value) : runTerminalChat(value);
          void action.finally(() => { commandBusy = false; terminal.focus(); });
        } else printLine('[Agentic] Wait for the current Agentic request to finish.');
      } else if (char === '\x03') {
        slashBuffer = null; chatBuffer = null;
        terminal.write('^C\r\n');
        bridge?.write('main', '\r');
      } else if (char === '\x7f' || char === '\b') {
        if (buffer.length > 1) {
          if (slashBuffer !== null) slashBuffer = slashBuffer.slice(0, -1);
          else chatBuffer = chatBuffer!.slice(0, -1);
          terminal.write('\b \b');
        }
      } else if (char >= ' ' && char <= '~') {
        if (slashBuffer !== null) slashBuffer += char;
        else chatBuffer += char;
        terminal.write(char);
      }
      continue;
    }
    if (char === '/') { slashBuffer = '/'; terminal.write('/'); continue; }
    if (char === '@') { chatBuffer = '@'; terminal.write('@'); continue; }
    bridge?.write('main', char);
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
void bridge?.getAgentActivity().then((snapshot) => { if (snapshot) consumeAgentActivity(snapshot); }).catch(() => {});


disposeAgentActivity = bridge?.onAgentActivity((snapshot) => {
  consumeAgentActivity(snapshot);
});

const resizeObserver = new ResizeObserver(() => { fitTerminal(); fitDrawer(); });
resizeObserver.observe(terminalElement); resizeObserver.observe(drawerElement);
window.addEventListener('beforeunload', () => {
  resizeObserver.disconnect();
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
