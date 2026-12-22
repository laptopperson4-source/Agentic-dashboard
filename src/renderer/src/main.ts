import './style.css';
import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { parseAddressedChatInput } from '../../shared/terminal-chat.ts';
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
  agents?: Array<{ id: string; name: string; role?: string; status: string; assignedModelId?: string | null; inputTokens?: number; outputTokens?: number; executionDurationMs?: number; startedAt?: string; lastActivityAt?: string; lastAction?: string; currentTaskId?: string | null; taskHistory?: Array<{ taskId: string; title: string; startedAt: string; endedAt?: string | null; status: string }> }>;
  models?: Array<{ id: string; displayName: string; modelId: string; provider: string }>;
  tasks?: Array<{ id: string; title: string; status: string; assignedAgentId?: string | null; createdAt?: string; updatedAt?: string; dispatchReason?: string | null; attemptCount?: number; maxAttempts?: number; lastError?: string | null }>;
  agentLogs?: Array<{ id: string; agentId: string; taskId?: string | null; kind: string; summary: string; content?: string | null; metadata?: Record<string, string | number | boolean | null> | null }>;
  agentMessages?: Array<{ id: string; objectiveId?: string | null; fromAgentId: string; kind: string; content: string }>;
  activity?: Array<{ id: string; type: string; summary: string; detail?: string | null }>;
};
let activityInitialized = false;
let lastAgentSnapshot: AgentActivitySnapshot | null = null;
let disposeAgentActivity: (() => void) | undefined;
const seenLogIds = new Set<string>();
const seenMessageIds = new Set<string>();
const seenApprovalIds = new Set<string>();
const seenActivityIds = new Set<string>();
const lastAgentStates = new Map<string, string>();
const lastAgentTaskIds = new Map<string, string>();
const lastTaskStates = new Map<string, string>();

function formatElapsed(startedAt?: string, endedAt?: string | null): string {
  if (!startedAt) return 'elapsed unavailable';
  const end = endedAt ? Date.parse(endedAt) : Date.now();
  const elapsed = Math.max(0, end - Date.parse(startedAt));
  if (!Number.isFinite(elapsed)) return 'elapsed unavailable';
  const seconds = Math.floor(elapsed / 1000);
  return seconds >= 3600
    ? Math.floor(seconds / 3600) + 'h ' + Math.floor((seconds % 3600) / 60) + 'm'
    : seconds >= 60 ? Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's' : seconds + 's';
}

function cleanDialogue(value: string, maxLength = 116): string {
  const clean = value.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean.length > maxLength ? clean.slice(0, maxLength - 1) + '…' : clean;
}

function consumeAgentActivity(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const snapshot = value as AgentActivitySnapshot;
  lastAgentSnapshot = snapshot;
  const agents = Array.isArray(snapshot.agents) ? snapshot.agents : [];
  const models = Array.isArray(snapshot.models) ? snapshot.models : [];
  const modelById = new Map(models.map((model) => [model.id, model.displayName + ' (' + model.modelId + ')']));
  const byId = new Map(agents.map((agent) => [agent.id, agent.name]));
  const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const logs = Array.isArray(snapshot.agentLogs) ? snapshot.agentLogs : [];
  const messages = Array.isArray(snapshot.agentMessages) ? snapshot.agentMessages : [];
  const approvals = Array.isArray(snapshot.pendingApprovals) ? snapshot.pendingApprovals : [];
  const activities = Array.isArray(snapshot.activity) ? snapshot.activity : [];
  if (!activityInitialized) {
    for (const log of logs) seenLogIds.add(log.id);
    for (const message of messages) seenMessageIds.add(message.id);
    for (const approval of approvals) seenApprovalIds.add(approval.id);
  for (const activity of activities) seenActivityIds.add(activity.id);
    for (const activity of activities) seenActivityIds.add(activity.id);
    for (const agent of agents) {
      lastAgentStates.set(agent.id, agent.status);
      if (agent.currentTaskId) lastAgentTaskIds.set(agent.id, agent.currentTaskId);
    }
    for (const task of tasks) lastTaskStates.set(task.id, task.status);
    activityInitialized = true;
    return;
  }
  const freshLogs = logs.filter((log) => !seenLogIds.has(log.id));
  const freshMessages = messages.filter((message) => !seenMessageIds.has(message.id));
  const freshApprovals = approvals.filter((approval) => approval.status === 'pending' && !seenApprovalIds.has(approval.id));
  const freshActivities = activities.filter((activity) => !seenActivityIds.has(activity.id));
  for (const log of logs) seenLogIds.add(log.id);
  for (const message of messages) seenMessageIds.add(message.id);
  for (const approval of approvals) seenApprovalIds.add(approval.id);
  for (const activity of freshActivities) {
    if (activity.summary.startsWith('Artifact written: ')) {
      terminal.writeln('\x1b[38;2;245;166;35m[ARTIFACT] ' + cleanDialogue(activity.summary, 220) + '\x1b[0m');
    }
  }
  for (const agent of agents) {
    const previous = lastAgentStates.get(agent.id);
    if (previous !== undefined && previous !== agent.status) {
      const taskId = agent.currentTaskId ?? lastAgentTaskIds.get(agent.id);
      const currentTask = agent.taskHistory?.find((item) => item.taskId === taskId);
      const model = agent.assignedModelId ? modelById.get(agent.assignedModelId) : undefined;
      terminal.writeln('\x1b[38;2;66;201;245m[AGENT] ' + agent.name + ' · ' + previous + ' → ' + agent.status
        + (model ? ' · ' + model : '') + (currentTask ? ' · ' + currentTask.title + ' · ' + formatElapsed(currentTask.startedAt, currentTask.endedAt) : '') + '\x1b[0m');
    }
    if (agent.currentTaskId) lastAgentTaskIds.set(agent.id, agent.currentTaskId);
    lastAgentStates.set(agent.id, agent.status);
  }
  for (const task of tasks) {
    const previous = lastTaskStates.get(task.id);
    if (previous !== undefined && previous !== task.status) {
      const taskAgent = task.assignedAgentId ? agents.find((item) => item.id === task.assignedAgentId) : undefined;
      const taskHistory = taskAgent?.taskHistory?.find((item) => item.taskId === task.id);
      terminal.writeln('\x1b[38;2;137;148;163m[TASK] ' + task.title + ' · ' + previous + ' → ' + task.status
        + (taskHistory ? ' · ' + formatElapsed(taskHistory.startedAt, taskHistory.endedAt) : '')
        + (task.attemptCount ? ' · attempt ' + task.attemptCount + '/' + (task.maxAttempts ?? '?') : '')
        + (task.dispatchReason ? ' · waiting: ' + cleanDialogue(task.dispatchReason) : '') + '\x1b[0m');
    }
    lastTaskStates.set(task.id, task.status);
  }
  for (const log of freshLogs) {
    if (log.kind === 'thought') continue;
    const agent = agents.find((item) => item.id === log.agentId);
    const actor = byId.get(log.agentId) ?? 'Agent';
    const model = agent?.assignedModelId ? modelById.get(agent.assignedModelId) : undefined;
    const task = log.taskId ? taskById.get(log.taskId) : undefined;
    const currentTask = agent?.taskHistory?.find((item) => item.taskId === log.taskId);
    const meta = [agent?.role, model, currentTask ? formatElapsed(currentTask.startedAt, currentTask.endedAt) : undefined].filter(Boolean).join(' · ');
    if (log.summary === 'Context updated from chat') {
      terminal.writeln('\x1b[38;2;245;166;35m↳ Context updated from chat · ' + actor + '\x1b[0m');
    } else {
      const colour = log.kind === 'error' ? '255;92;103' : log.kind === 'tool' ? '66;201;245' : '137;148;163';
      terminal.writeln('\x1b[38;2;' + colour + 'm· [' + actor + '] [' + log.kind + '] ' + cleanDialogue(log.summary) + (meta ? ' · ' + cleanDialogue(meta) : '') + '\x1b[0m');
      if (log.kind === 'tool' && log.content) terminal.writeln('  ' + cleanDialogue(log.content, 700));
      if (log.kind === 'error' && log.content) terminal.writeln('  ' + cleanDialogue(log.content, 700));
      if (task?.dispatchReason) terminal.writeln('  Waiting: ' + cleanDialogue(task.dispatchReason));
    }
  }
  for (const approval of freshApprovals) {
    terminal.write('\x07');
    terminal.writeln('\x1b[38;2;245;166;35m[APPROVAL REQUIRED] ' + approval.id + ' · ' + cleanDialogue(approval.summary) + '\x1b[0m');
    terminal.writeln('  Review with /approvals, then use /approve <id> or /deny <id>.');
  }
  for (const message of freshMessages) {
    if (message.fromAgentId === 'terminal:user' || message.objectiveId?.startsWith('terminal:')) continue;
    if (['result', 'answer', 'finding', 'question', 'delegation', 'status'].includes(message.kind)) {
      terminal.writeln('\x1b[38;2;245;166;35m[' + (byId.get(message.fromAgentId) ?? 'AGENT').toUpperCase() + ' · ' + message.kind.toUpperCase() + '] ' + cleanDialogue(message.content) + '\x1b[0m');
    }
  }
}

let starting = false;
let mainShellId = '';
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
  mainShellId = shellId;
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
function currentSnapshot(): AgentActivitySnapshot { return lastAgentSnapshot ?? {}; }
async function runSlashCommand(raw: string): Promise<void> {
  const addressed = parseAddressedChatInput(raw);
  if (addressed) {
    await runSlashCommand('/chat ' + addressed.agentId + ' ' + addressed.message);
    return;
  }
  if (raw.trim().startsWith('@')) {
    printLine('Usage: @team <message> or @<agent-name|role|agent-id> <message>');
    return;
  }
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
        printLine('  /stop <task-id>      Alias for safe task cancellation');
        printLine('  /chat <agent|role|team> <message>  Message a specific agent or the team');
        printLine('  @team <message>       Ask the available agents by role');
        printLine('  @<agent> <message>    Address an agent by name, role or ID');
        printLine('  /team <message>      Ask one available agent per core role');
        printLine('  /inject <agent> <message>  Queue a directive for the agent next turn');
        printLine('  /pause-agent <agent>      Pause future task dispatch to an agent');
        printLine('  /resume-agent <agent>     Resume future task dispatch to an agent');
        printLine('  /cancel <task-id>         Request safe task cancellation');
        printLine('  /history <agent-id>       Show saved direct conversation history');
        printLine('  /artifacts [folder]       Browse .agentic/artifacts');
        printLine('  /preview <file>           Preview a supported artifact file');
        printLine('  /shell restart            Restart the primary shell after it exits');
        printLine('  Other input is sent to the real system shell.');
        break;
      case '/agents':
        if (!agents.length) { printLine('No agents are currently registered.'); break; }
        printLine('\x1b[38;2;245;166;35mAGENTS\x1b[0m');
        for (const agent of agents) { const model = snapshot.models?.find((item) => item.id === agent.assignedModelId); const currentTask = agent.taskHistory?.find((item) => item.taskId === agent.currentTaskId); printLine('  ' + agent.name + ' (' + agent.id + ') [' + (agent.role || 'unassigned') + ']  ' + agent.status + (model ? ' · ' + model.displayName : '') + (currentTask ? ' · ' + currentTask.title + ' · ' + formatElapsed(currentTask.startedAt) : '') + (agent.lastAction ? ' · ' + agent.lastAction : '')); }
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
      case '/chat':
      case '/team': {
        const separator = args.indexOf(' ');
        const agentId = command === '/team' ? 'team' : (separator < 0 ? '' : args.slice(0, separator).replace(/^@/, ''));
        const message = command === '/team' ? args : (separator < 0 ? '' : args.slice(separator + 1).trim());
        if (!agentId || !message) { printLine('Usage: /chat <agent-name|role|agent-id> <message>  or  /team <message>'); break; }
        const result = await bridge?.request('/api/terminal/chat', 'POST', { agentId, message });
        const answers = result && typeof result === 'object' && Array.isArray((result as { answers?: unknown[] }).answers)
          ? (result as { answers: Array<{ agentId: string; agentName: string; role: string; model: string; answer: string; ok: boolean; error?: string }> }).answers : [];
        if (!answers.length) { printLine('No agent response was returned.'); break; }
        for (const answer of answers) {
          printLine('');
          printLine('\\x1b[1;38;2;245;166;35m[' + answer.agentName + ' · ' + answer.role + ']\\x1b[0m  ' + answer.model);
          if (answer.ok) for (const line of answer.answer.split(/\r?\n/)) printLine(safeTerminalLine(line));
          else printLine('\\x1b[38;2;255;92;103m' + safeTerminalLine(answer.error || 'Agent could not answer.') + '\\x1b[0m');
        }
        break;
      }
      case '/shell': {
        if (args !== 'restart') { printLine('Usage: /shell restart'); break; }
        if (!mainShellId) { printLine('No primary shell has been selected yet.'); break; }
        await startShell(mainShellId);
        break;
      }
      case '/history': {
        if (!args) { printLine('Usage: /history <agent-id>'); break; }
        const result = await bridge?.request('/api/terminal/chat/' + encodeURIComponent(args)) as { messages?: Array<{ role: string; content: string; createdAt: string }> };
        const messages = result?.messages ?? [];
        if (!messages.length) { printLine('No saved terminal conversation for ' + args + '.'); break; }
        printLine('\x1b[38;2;245;166;35mSAVED CONVERSATION · ' + args + '\x1b[0m');
        for (const item of messages) printLine('[' + new Date(item.createdAt).toLocaleString() + '] ' + (item.role === 'user' ? 'YOU' : 'AGENT') + ': ' + safeTerminalLine(item.content));
        break;
      }
      case '/artifacts': {
        const relative = args ? args.replace(/\\/g, '/') : '';
        const path = '.agentic/artifacts' + (relative ? '/' + relative.replace(/^\/+/, '') : '');
        const result = await bridge?.request('/api/terminal/artifacts?path=' + encodeURIComponent(path)) as { path?: string; entries?: Array<{ path: string; type: string; size: number | null }> };
        printLine('\x1b[38;2;245;166;35mARTIFACTS · ' + (result?.path || path) + '\x1b[0m');
        if (!result?.entries?.length) printLine('  No artifacts in this folder.');
        for (const entry of result?.entries ?? []) printLine('  ' + (entry.type === 'directory' ? '[DIR] ' : '[FILE] ') + entry.path + (entry.size === null ? '' : ' · ' + entry.size + ' bytes'));
        break;
      }
      case '/preview': {
        if (!args) { printLine('Usage: /preview <path-inside-.agentic/artifacts>'); break; }
        const path = args.startsWith('.agentic/artifacts/') ? args : '.agentic/artifacts/' + args.replace(/^\/+/, '');
        const result = await bridge?.request('/api/terminal/artifacts/read', 'POST', { path }) as { path?: string; content?: string; size?: number };
        printLine('\x1b[38;2;245;166;35mPREVIEW · ' + (result?.path || path) + ' · ' + (result?.size ?? 0) + ' bytes\x1b[0m');
        for (const line of (result?.content ?? '').split(/\r?\n/)) printLine(safeTerminalLine(line));
        break;
      }
      case '/inject':
      case '/pause-agent':
      case '/resume-agent': {
        const separator = args.indexOf(' ');
        const agentId = separator < 0 ? args : args.slice(0, separator);
        const message = separator < 0 ? '' : args.slice(separator + 1).trim();
        if (!agentId || (command === '/inject' && !message)) { printLine('Usage: /inject <agent-id|name> <message>  or  /pause-agent <agent-id|name>  or  /resume-agent <agent-id|name>'); break; }
        const action = command === '/inject' ? 'inject' : command === '/pause-agent' ? 'pause-agent' : 'resume-agent';
        const result = await bridge?.request('/api/terminal/control', 'POST', { action, agentId, ...(message ? { message } : {}) });
        const payload = result && typeof result === 'object' ? result as { ok?: boolean; queued?: boolean; updated?: boolean; message?: string; agentName?: string } : {};
        printLine(payload.ok ? (payload.message || (action === 'inject' ? 'Directive queued for the next model-turn boundary.' : 'Agent dispatch setting updated.')) : (payload.message || 'Control request was not accepted.'));
        break;
      }
      case '/cancel':
      case '/stop': {
        if (!args) { printLine('Usage: ' + command + ' <task-id>'); break; }
        const result = await bridge?.request('/api/terminal/control', 'POST', { action: 'cancel-task', taskId: args });
        const payload = result && typeof result === 'object' ? result as { ok?: boolean; requested?: boolean; completed?: boolean; message?: string } : {};
        if (payload.ok && payload.completed) printLine('Runtime confirmed cancellation of task ' + args + '.');
        else if (payload.ok && payload.requested) printLine('Cancellation requested for ' + args + '. ' + (payload.message || 'Waiting for the runtime to unwind.'));
        else printLine(payload.message || 'Task cancellation was not accepted.');
        break;
      }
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
        else { slashBuffer = null; terminal.write('\b \b'); }
      } else if (char >= ' ' && char !== '\x7f') {
        slashBuffer += char;
        terminal.write(char);
      }
      continue;
    }
    if (char === '/' || char === '@') { slashBuffer = char; terminal.write(char); continue; }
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
