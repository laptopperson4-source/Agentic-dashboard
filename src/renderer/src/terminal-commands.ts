import type { AgentActivitySnapshot } from './terminal-activity.ts';

export type SlashDeps = {
  bridge: any;
  printLine: (value?: string) => void;
  printCommandError: (error: unknown) => void;
  currentSnapshot: () => AgentActivitySnapshot;
  consumeAgentActivity: (snapshot: unknown) => void;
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
  const { bridge, printLine, printCommandError, currentSnapshot, consumeAgentActivity, startShell, getMainShellId } = deps;
  const mainShellId = getMainShellId();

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
        printLine('  /pause               Immediately pause all tasks, including active executions');
        printLine('  /resume              Resume all paused tasks');
        printLine('  /task pause <id>     Immediately pause one task');
        printLine('  /task resume <id>    Resume one paused task');
        printLine('  /tasks pause-all | resume-all | delete-all');
        printLine('  /runtime reset       Clear agent logs, activity and terminal messages');
        printLine('  /clear               Clear terminal screen and scrollback');
        printLine('  /stop <task-id>      Alias for safe task cancellation');
        printLine('  /chat <role|team> <message>  Message an agent by role or message the team');
        printLine('  @team <task>          Create a team objective for the Coordinator');
        printLine('  @<role> <task>        Assign executable work to that role');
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
        const payload = result && typeof result === 'object'
          ? result as { approved?: string; denied?: string; snapshot?: unknown }
          : {};
        const confirmed = command === '/approve' ? payload.approved === args : payload.denied === args;
        if (!confirmed) { printLine('The runtime did not confirm that approval ' + args + ' was resolved.'); break; }
        printLine(command === '/approve' ? 'Runtime confirmed approval: ' + args : 'Runtime confirmed denial: ' + args);
        if (payload.snapshot) consumeAgentActivity(payload.snapshot);
        break;
      }
      case '/pause':
      case '/resume': {
        const result = await bridge?.request('/api/runtime/' + (command === '/pause' ? 'pause' : 'resume'), 'POST') as { dispatchPaused?: boolean; paused?: number; interrupted?: number; resumed?: number; snapshot?: unknown };
        if (typeof result?.dispatchPaused !== 'boolean') { printLine('The runtime did not confirm the task control operation.'); break; }
        if (result.snapshot) consumeAgentActivity(result.snapshot);
        if (command === '/pause') printLine('All tasks paused. ' + (result.paused ?? 0) + ' task(s) suspended; ' + (result.interrupted ?? 0) + ' active execution(s) interrupted.');
        else printLine('Runtime resumed. ' + (result.resumed ?? 0) + ' paused task(s) requeued.');
        break;
      }
      case '/task': {
        const [action, taskId] = args.split(/\\s+/, 2);
        if (!['pause', 'resume'].includes(action || '') || !taskId) { printLine('Usage: /task <pause|resume> <task-id>'); break; }
        const result = await bridge?.request('/api/tasks/' + encodeURIComponent(taskId) + '/' + action, 'POST') as { ok?: boolean; message?: string; snapshot?: unknown };
        if (result?.snapshot) consumeAgentActivity(result.snapshot);
        printLine(result?.message || (result?.ok ? 'Task control confirmed.' : 'Task control was not accepted.'));
        break;
      }
      case '/tasks': {
        if (!['pause-all', 'resume-all', 'delete-all'].includes(args)) { printLine('Usage: /tasks <pause-all|resume-all|delete-all>'); break; }
        const result = args === 'pause-all'
          ? await bridge?.request('/api/tasks/pause-all', 'POST') as { paused?: number; interrupted?: number; snapshot?: unknown }
          : args === 'resume-all'
            ? await bridge?.request('/api/tasks/resume-all', 'POST') as { resumed?: number; snapshot?: unknown }
            : await bridge?.request('/api/tasks', 'DELETE') as { deleted?: number; snapshot?: unknown };
        if (result?.snapshot) consumeAgentActivity(result.snapshot);
        if (args === 'pause-all') printLine('Paused ' + (result?.paused ?? 0) + ' task(s); interrupted ' + (result?.interrupted ?? 0) + ' active execution(s).');
        else if (args === 'resume-all') printLine('Requeued ' + (result?.resumed ?? 0) + ' paused task(s).');
        else printLine('Permanently deleted ' + (result?.deleted ?? 0) + ' task record(s).');
        break;
      }
      case '/runtime': {
        if (args !== 'reset') { printLine('Usage: /runtime reset'); break; }
        const result = await bridge?.request('/api/runtime/reset', 'POST') as { cleared?: number; snapshot?: unknown };
        if (result?.snapshot) consumeAgentActivity(result.snapshot);
        printLine('Cleared ' + (result?.cleared ?? 0) + ' runtime activity/log/message record(s). Tasks were not deleted.');
        break;
      }
      case '/clear':
        printLine('\\x1b[2J\\x1b[H\\x1b[3J');
        break;
      case '/chat':
      case '/team': {
        const separator = args.indexOf(' ');
        const agentId = command === '/team' ? 'team' : (separator < 0 ? '' : args.slice(0, separator).replace(/^@/, ''));
        const message = command === '/team' ? args : (separator < 0 ? '' : args.slice(separator + 1).trim());
        if (!agentId || !message) { printLine('Usage: /chat <role> <message>  or  /team <message>'); break; }
        const result = await bridge?.request('/api/terminal/chat', 'POST', { agentId, message });
        const answers = result && typeof result === 'object' && Array.isArray((result as { answers?: unknown[] }).answers)
          ? (result as { answers: Array<{ agentId: string; agentName: string; role: string; model: string; answer: string; ok: boolean; error?: string }> }).answers : [];
        if (!answers.length) { printLine('No agent response was returned.'); break; }
        for (const answer of answers) {
          printLine('');
          printLine('\x1b[1;38;2;245;166;35m[' + answer.agentName + ' · ' + answer.role + ']\x1b[0m  ' + answer.model);
          if (answer.ok) for (const line of answer.answer.split(/\r?\n/)) printLine(safeTerminalLine(line));
          else printLine('\x1b[38;2;255;92;103m' + safeTerminalLine(answer.error || 'Agent could not answer.') + '\x1b[0m');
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
