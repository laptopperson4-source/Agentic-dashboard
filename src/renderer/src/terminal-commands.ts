import { parseAddressedChatInput } from '../../shared/terminal-chat.ts';

export type SlashDeps = {
  bridge: any;
  printLine: (value?: string) => void;
  printCommandError: (error: unknown) => void;
  currentSnapshot: () => any;
  startShell: (shellId: string) => Promise<void>;
  getMainShellId: () => string;
};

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

function safeTerminalLine(value: string): string {
  return value
    .replace(/\x1B(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1B\\))/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

export async function runSlashCommand(raw: string, deps: SlashDeps): Promise<void> {
  const { bridge, printLine, printCommandError, currentSnapshot, startShell, getMainShellId } = deps;
  const mainShellId = getMainShellId();

  const addressed = parseAddressedChatInput(raw);
  if (addressed) {
    await runSlashCommand('/chat ' + addressed.agentId + ' ' + addressed.message, deps);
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
        for (const agent of agents) {
          const model = snapshot.models?.find((item: any) => item.id === agent.assignedModelId);
          const currentTask = agent.taskHistory?.find((item: any) => item.taskId === agent.currentTaskId);
          printLine('  ' + agent.name + ' (' + agent.id + ') [' + (agent.role || 'unassigned') + ']  ' + agent.status + (model ? ' \u00b7 ' + model.displayName : '') + (currentTask ? ' \u00b7 ' + currentTask.title + ' \u00b7 ' + formatElapsed(currentTask.startedAt) : '') + (agent.lastAction ? ' \u00b7 ' + agent.lastAction : ''));
        }
        break;
      case '/status': {
        const activeAgents = agents.filter((agent: any) => !['idle','offline','retiring'].includes(agent.status)).length;
        const activeTasks = tasks.filter((task: any) => task.status === 'in-progress').length;
        const queuedTasks = tasks.filter((task: any) => task.status === 'queued').length;
        printLine('\x1b[38;2;245;166;35mSESSION STATUS\x1b[0m');
        printLine('  Agents: ' + activeAgents + ' active / ' + agents.length + ' registered');
        printLine('  Tasks:  ' + activeTasks + ' running \u00b7 ' + queuedTasks + ' queued \u00b7 ' + tasks.filter((task: any) => task.status === 'completed').length + ' completed \u00b7 ' + tasks.filter((task: any) => task.status === 'failed').length + ' failed');
        const runtime = await bridge?.request('/api/runtime');
        if (runtime && typeof runtime === 'object') printLine('  Dispatch: ' + ((runtime as { dispatchPaused?: boolean }).dispatchPaused ? 'paused' : 'running'));
        break;
      }
      default:
        printLine('Unknown Agentic command: ' + command + '. Type /help. Shell commands do not begin with /.');
    }
  } catch (error) { printCommandError(error); }
}
