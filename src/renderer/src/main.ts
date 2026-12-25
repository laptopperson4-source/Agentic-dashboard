import { EARLIER, belongs, memory, newTask, renderSidebar, save, saved, type Task } from './tasks.ts';
import './style.css';
import { describeStep, isNoise } from './steps.ts';
import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { runSlashCommand } from './terminal-commands.ts';
import { parseAddressedTaskInput, parseDirectChatInput } from '../../shared/terminal-chat.ts';
import { findFoxIncompatibleAssignments, type AgentActivitySnapshot } from './terminal-activity.ts';
import { FOX, sprite, logo } from './pixels.ts';

type Line = { at: number; kind: string; text: string; agent?: string; model?: string; name?: string; detail?: string };
type Agent = NonNullable<AgentActivitySnapshot['agents']>[number] & { assignedModelId?: string | null; paused?: boolean; inputTokens?: number; outputTokens?: number };

const bridge = window.agenticTerminal;
const root = document.querySelector<HTMLDivElement>('#app')!;
let snap: AgentActivitySnapshot & { onboardingCompleted?: boolean } = {};
let shellId = '', expanded = false, viewing = '', choice = 1, seen = '', done = -1, cheerUntil = 0;

root.innerHTML = `<div id="bar"></div><div id="screen"><nav id="tasks" aria-label="Tasks"></nav><div id="stage"><div id="log" role="log"></div><div id="card" hidden></div></div>
<aside><ul id="party" aria-label="Agents"></ul><div id="fox"></div></aside></div>
<div id="dock"><div id="ask" role="alertdialog" aria-label="Approval request" hidden></div>
<div id="thinking" hidden><button id="thinking-toggle" type="button" aria-expanded="false" aria-controls="thinking-panel"><span id="thinking-label">Agent activity</span><span class="thinking-chevron" aria-hidden="true">▾</span></button><div id="thinking-panel" hidden></div></div>
<div id="prompt"><span id="where"></span>&gt;<div class="field"><div id="echo" aria-hidden="true"></div><textarea id="input" aria-label="Task or command" spellcheck="false"></textarea></div></div>
<div id="menu"></div></div>
<div id="shell" hidden></div>
<div id="title" hidden>${logo('AGENTIC')}${sprite(FOX, 144)}<p>PRESS ENTER</p></div>`;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>('#' + id)!;
const input = $<HTMLTextAreaElement>('input'), log = $('log'), host = $('shell'), title = $('title');
const thinkingToggle = $<HTMLButtonElement>('thinking-toggle'), thinkingLabel = $('thinking-label'), thinkingPanel = $('thinking-panel');
let thinkingExpanded = false;
thinkingToggle.addEventListener('click', () => { thinkingExpanded = !thinkingExpanded; thinkingToggle.setAttribute('aria-expanded', String(thinkingExpanded)); thinkingPanel.hidden = !thinkingExpanded; });

const el = (tag: string, cls = '', text = '') => { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
const clean = (v: string) => v.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '');
const agentList = () => (snap.agents ?? []).filter((a) => a.status !== 'retiring') as Agent[];
const label = (a: Agent) => { const s = a.name.replace(/-[0-9a-f]{4,}$/, ''); return agentList().filter((o) => o.name.startsWith(s)).length > 1 ? a.name : s; };
const isBusy = (a: Agent) => !['idle', 'offline'].includes(a.status);
const isThinking = (a: Agent) => ['working', 'thinking', 'researching', 'testing'].includes(a.status);
const pendingList = () => (snap.pendingApprovals ?? []).filter((a) => a.status === 'pending');

let current: Task = saved.tasks.find((t) => !t.archived) ?? saved.tasks[0] ?? newTask('');
let showArchived = false;
function print(text: string, kind = 'note', task: Task = current): void {
  task.lines.push({ at: Date.now(), kind, text: clean(text) });
  task.lines.splice(0, task.lines.length - 300);
  save();
  draw();
}
function sidebar(): void {
  if (!saved.tasks.includes(current)) current = saved.tasks.find((t) => !t.archived) ?? saved.tasks[0] ?? newTask('');
  renderSidebar(root.querySelector<HTMLElement>('#tasks')!, current, showArchived, {
    open: openTask, create: () => void createTask(), refresh: sidebar,
    toggle: () => { showArchived = !showArchived; sidebar(); },
  });
}
function openTask(task: Task): void {
  current = task;
  root.querySelector('#where')!.textContent = [task.folder.split(/[\\/]/).pop(), task.cwd].filter(Boolean).join('/');
  root.querySelector<HTMLElement>('#log')!.dataset.key = '';
  sidebar();
  draw();
  root.querySelector<HTMLTextAreaElement>('#input')!.focus();
}
async function createTask(): Promise<void> {
  const folder = await bridge?.pickFolder(current.folder);
  if (folder) openTask(newTask(folder));
}

function view(name: string): void {
  const agent = agentList().find((a) => a.name === name || label(a) === name) ?? agentList().find((a) => a.name.toLowerCase().startsWith(name.toLowerCase()));
  if (!name || !agent) return print('Use /view followed by an agent name.', 'error');
  viewing = agent.id;
  draw();
}

async function submit(raw: string): Promise<void> {
  if (/^\/fox(?:\s|$)/i.test(raw)) return recap();
  if (raw === '/dashboard') {
    print('> ' + raw, 'user');
    try { const url = await bridge!.getDashboardUrl(); await bridge!.openExternal(url); print('Opened ' + url); }
    catch (error) { print('Could not open the dashboard: ' + String(error), 'error'); }
    return;
  }
  if (/^\/view\b/.test(raw)) return view(raw.slice(5).trim());
  if (!bridge) return;
  const task = current;
  if (task.id === EARLIER) return print('This is your old history. Press Ctrl+N for a new task.', 'error');
  const say = (text: string, kind = 'note') => print(text, kind, task);
  const results = ((snap as { tasks?: { objectiveId: string; result: string | null }[] }).tasks ?? []).filter((t) => t.result && task.objectives.includes(t.objectiveId)).map((t) => t.result!);
  const earlier = memory(task, results);
  if (!task.lines.some((l) => l.kind === 'user')) { task.title = raw.slice(0, 48); sidebar(); }
  const scoped = { ...bridge, request: async (path: string, method?: string, data?: unknown) => {
    const inFolder = method === 'POST' && /^\/api\/(objectives|tasks|terminal\/do)$/.test(path);
    const result = await bridge!.request(path, method as 'POST', inFolder ? { projectRoot: task.folder || undefined, ...(data as object) } : data);
    const made = result as { objective?: { id?: string }; task?: { id?: string } } | null;
    const id = made?.objective?.id ?? (inFolder ? made?.task?.id : undefined);
    if (id) { task.objectives.push(id); save(); }
    return result;
  } };
  viewing = '';
  if (!/^\/(approve|deny)/.test(raw)) say('> ' + raw, 'user');
  const directChat = parseDirectChatInput(raw);
  const addressedTask = parseAddressedTaskInput(raw);
  try {
    if (directChat) {
      say('waiting for replies...');
      const target = directChat.agentId === 'team' ? null : agentList()
        .filter((item) => item.role === directChat.agentId && item.status !== 'offline' && item.status !== 'retiring' && item.assignedModelId)
        .sort((a, b) => Number(a.status !== 'idle' || a.paused) - Number(b.status !== 'idle' || b.paused))[0];
      if (directChat.agentId !== 'team' && !target) {
        say('No agent is currently assigned to the ' + directChat.agentId + ' role.', 'error');
        return;
      }
      const result = await scoped.request('/api/terminal/chat', 'POST', {
        agentId: target?.id ?? 'team', role: directChat.agentId, message: directChat.message,
      }) as { answers?: { agentId: string; agentName: string; role: string; model: string; answer: string; ok: boolean; error?: string }[] };
      for (const a of result.answers ?? []) task.lines.push({ at: Date.now(), kind: a.ok ? 'reply' : 'reply failed', agent: a.agentId, name: a.agentName + (a.role ? ' [' + a.role + ']' : ''), model: a.model, text: clean(a.ok ? a.answer : a.error ?? 'No answer.') });
      if (!result.answers?.length) say('No agent replied.', 'error');
      draw();
    } else if (addressedTask) {
      const target = addressedTask.target.toLowerCase();
      const description = addressedTask.task;
      if (target === 'team') {
        await scoped.request('/api/objectives', 'POST', { title: description.slice(0, 180), description: description.slice(0, 3000) });
        say('Objective created. The Coordinator will plan and delegate the work.');
      } else {
        const candidates = agentList().filter((item) => item.role === target);
        const agent = candidates.find((item) => item.status === 'idle' && !item.paused && item.assignedModelId);
        if (!agent) {
          say('No idle agent is available for the ' + target + ' role. Check /agents or resume an agent assigned to that role.', 'error');
        } else if (agent.role === 'coordinator') {
          await scoped.request('/api/objectives', 'POST', {
            title: description.slice(0, 180),
            description: description.slice(0, 3000),
            coordinatorAgentId: agent.id,
          });
          say('Objective assigned to ' + agent.name + '. The Coordinator will delegate implementation to the appropriate specialist roles.');
        } else {
          await scoped.request('/api/tasks', 'POST', {
            title: description.slice(0, 160),
            description: description.slice(0, 2000),
            assignedAgentId: agent.id,
            requiredRole: agent.role,
            status: 'queued',
          });
          say('Task assigned to ' + agent.name + ' [' + agent.role + '].');
        }
      }
    } else if (raw.startsWith('@')) {
      say('Usage: @team <task> or @<role> <task>. Use /chat <role> <message> for a direct conversation.', 'error');
    } else if (raw.startsWith('/')) {
      await runSlashCommand(raw, {
        bridge: scoped, startShell, getMainShellId: () => shellId,
        printLine: (value = '') => say(value),
        printCommandError: (error) => say(String(error), 'error'),
        currentSnapshot: () => snap,
        consumeAgentActivity: update,
      });
    } else {
      const file = await scoped.request('/api/terminal/do', 'POST', { message: raw, last: task.lastFile, cwd: task.cwd }) as { handled: boolean; ok?: boolean; path?: string; note?: string; content?: string; cwd?: string };
      if (file.handled) {
        task.cwd = file.cwd ?? task.cwd;
        save(); if (task === current) openTask(task);
        say(file.note ?? '', file.ok ? 'note' : 'error');
        if (file.ok) task.lastFile = file.path ?? task.lastFile;
        if (file.content) { task.lines.push({ at: Date.now(), kind: 'reply file', name: file.path, text: clean(file.content.slice(0, 20000)) }); draw(); }
        return;
      }
      await scoped.request('/api/objectives', 'POST', { title: raw.slice(0, 180), description: earlier + (task.cwd ? `Work inside the folder ${task.cwd}.\n` : '') + raw.slice(0, 1400) });
      say('Objective created. The Coordinator will plan and delegate the work.');
    }
  } catch (error) { say(error instanceof Error ? error.message : String(error), 'error'); }
}

/* Prompt with a block cursor, completion and history */
const COMMANDS = ['/dashboard', '/fox', '/view', '/help', '/agents', '/status', '/logs', '/approvals', '/pause', '/resume', '/stop', '/history', '/artifacts', '/preview'];
function suggestions(): string[] {
  const v = input.value;
  const names = agentList().map(label);
  const roles = ['team', 'architect', 'researcher', 'developer', 'reviewer', 'tester', 'debugger', 'coordinator'];
  const all = v.startsWith('/view ') ? names.map((n) => '/view ' + n) : /^\/\S*$/.test(v) ? COMMANDS : /^@\S*$/.test(v) ? roles.map((role) => '@' + role) : [];
  return all.filter((item) => item.startsWith(v) && item !== v);
}
let picked = 0;
function echo(): void {
  const v = input.value, i = input.selectionStart;
  $('echo').replaceChildren(v.slice(0, i), el('span', 'block', v[i] && v[i] !== '\n' ? v[i] : ' '), v.slice(v[i] === '\n' ? i : i + 1));
  const items = suggestions();
  picked = Math.min(picked, Math.max(0, items.length - 1));
  $('menu').replaceChildren(...items.map((item, n) => {
    const row = el('div', n === picked ? 'first' : '', item);
    row.onmousedown = (e) => { e.preventDefault(); input.value = item + ' '; echo(); };
    return row;
  }));
  $('menu').children[picked]?.scrollIntoView({ block: 'nearest' });
}
/* The fox watches the team: it flags what needs you and gives a recap when clicked. */
// Fox is a deterministic local status companion, not a model-backed agent.
let petted = 0;
const modelOf = (a: Agent) => { const m = (snap.models ?? []).find((x) => x.id === a.assignedModelId); return m?.displayName ?? ''; };
function troubles() {
  const logs = (snap.agentLogs ?? []) as unknown as { agentId: string; summary: string; content: string | null; kind: string; timestamp: string }[];
  const recent = (ms: number) => logs.filter((l) => Date.now() - Date.parse(l.timestamp) < ms);
  return {
    wrong: findFoxIncompatibleAssignments(agentList(), snap.models ?? []),
    limited: recent(60_000).some((l) => /rate limit|HTTP 429/i.test(l.summary + l.content)),
    failed: recent(600_000).filter((l) => l.summary.startsWith('Task failed')),
  };
}
function thought(): { mood: string; say: string } {
  const waiting = pendingList()[0], busy = agentList().filter(isBusy), t = troubles();
  if (Date.now() < petted) return { mood: 'cheer', say: 'Hehe. Thanks!' };
  if (waiting) return { mood: 'alert', say: `${waiting.agentName ?? 'Someone'} needs a yes or no.` };
  if (Date.now() < cheerUntil) return { mood: 'cheer', say: 'Quest cleared!' };
  if (t.limited) return { mood: 'alert', say: 'Rate limit! Give it a minute.' };
  if (busy.length) return { mood: 'type', say: busy.length === 1 ? `${label(busy[0])} is on it.` : `${busy.length} agents on the job.` };
  if (t.wrong.length) return { mood: 'alert', say: `${label(t.wrong[0])} has the wrong kind of model. Click me.` };
  if (t.failed.length) return { mood: 'alert', say: 'Something failed. Click me.' };
  return { mood: 'sleep', say: 'z z z' };
}
function recap(): void {
  petted = Date.now() + 2500;
  const busy = agentList().filter(isBusy), waiting = pendingList(), t = troubles();
  print([
    'FOX REPORT · LOCAL STATUS SUMMARY',
    busy.length ? 'Working: ' + busy.map(label).join(', ') : 'Nobody is working right now.',
    ...waiting.map((w) => `Waiting on you: ${w.agentName ?? 'agent'} wants to ${w.summary}`),
    ...t.failed.slice(0, 3).map((l) => l.summary.slice(0, 90)),
    ...t.wrong.map((a) => `${label(a)} is assigned ${modelOf(a)}, which is incompatible with its ${a.role ?? 'agent'} role. Reassign it to an eligible model.`),
    t.limited ? 'A model hit its rate limit in the last minute.' : '',
    !busy.length && !waiting.length ? 'Type a task, or @team to ask everyone.' : '',
  ].filter(Boolean).join('\n'), 'user');
  log.scrollTop = log.scrollHeight;
}
$('fox').onclick = recap;

const opened = new Set<string>();
const history: string[] = [];
let cursor = 0;
input.addEventListener('input', () => { picked = 0; echo(); });
document.addEventListener('selectionchange', echo);
input.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  const next = pendingList()[0];
  const items = suggestions();
  if (next && !input.value && ['ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key)) {
    if (e.key !== 'Enter') choice = choice ? 0 : 1;
    else if (!e.repeat) void submit((choice ? '/deny ' : '/approve ') + next.id);
    draw();
  } else if (items.length && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    picked = (picked + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
  } else if (items.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
    input.value = items[picked] + ' ';
    picked = 0;
  }
  else if (e.key === 'Escape') { if (viewing) viewing = ''; else input.value = ''; draw(); }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    cursor = Math.max(0, Math.min(history.length, cursor + (e.key === 'ArrowUp' ? -1 : 1)));
    input.value = history[cursor] ?? '';
  } else if (e.key === 'Enter' && !e.shiftKey) {
    const raw = input.value.trim();
    if (raw) { cursor = history.push(raw); input.value = ''; void submit(raw); log.scrollTop = log.scrollHeight; }
  } else return;
  e.preventDefault();
  echo();
});

/* Battle log */
const VERBS: [RegExp, string][] = [[/^Started task: /, 'takes on '], [/^Completed task: /, 'clears '], [/^Task failed: /, 'is knocked back: ']];
function tidy(l: Line): string {
  let text = VERBS.reduce((t, [from, to]) => t.replace(from, to), l.text).replace(/[`*#]+/g, '').replace(/\s+/g, ' ');
  const model = /(?:Rate limit reached|Request too large) for model ([\w./-]+)/.exec(text)?.[1];
  if (model) return text.includes('too large') ? `request too large for ${model}` : `rate limit hit on ${model}`;
  if (l.kind === 'error') text = (/"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)?.[1] ?? text).slice(0, 180);
  return text;
}

/** Turns markdown from a model into plain terminal text. */
function plain(text: string): string {
  const message = /"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)?.[1];
  return (message ?? text)
    .replace(/^\s*\|?[\s:|-]{3,}\|?\s*$\n?/gm, '')
    .replace(/^\s*\|(.*)\|\s*$/gm, (_m, row: string) => row.split('|').map((c) => c.trim()).join('  ·  '))
    .replace(/^#{1,6}\s+|\*\*|`/gm, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

function reply(l: Line, who?: Agent): HTMLElement {
  const box = el('section', (who?.role ?? '') + ' ' + l.kind);
  const head = el('header');
  head.append(el('b', '', who ? label(who) : l.name ?? 'agent'), el('small', '', l.model ?? ''));
  box.append(head, el('p', '', l.kind.endsWith('file') ? l.text : plain(l.text)));
  return box;
}

function battle(lines: Line[]): HTMLElement[] {
  const agents = new Map(agentList().map((a) => [a.id, a]));
  const rows: HTMLElement[] = [];
  let last: string | undefined;
  const latest = new Map<string, HTMLElement>(), open = new Map<string, { list: HTMLElement; head: HTMLElement; thoughts: number; tools: number }>();
  const row = (cls: string, text: string, who?: Agent) => {
    const p = el('p', 'row ' + cls);
    p.append(el('b', who?.role ?? '', who ? label(who) : ''), el('span', '', text));
    return p;
  };
  // Thoughts and tool calls fold into one block under the agent doing the work.
  const fold = (l: Line) => {
    const id = l.agent ?? '';
    let group = open.get(id);
    if (!group) {
      const box = document.createElement('details'), head = el('summary'), list = el('div'), key = id + l.at;
      box.open = expanded || opened.has(key);
      box.ontoggle = () => { if (box.open) opened.add(key); else opened.delete(key); };
      box.append(head, list);
      const above = latest.get(id);
      if (above) rows.splice(rows.indexOf(above) + 1, 0, box);
      else { rows.push(row('first', 'working', agents.get(id)), box); last = id; }
      group = { list, head, thoughts: 0, tools: 0 };
      open.set(id, group);
    }
    if (l.kind === 'thought') { group.thoughts++; group.list.append(el('p', 'thought', plain(l.detail ?? l.text))); }
    else {
      group.tools++;
      const step = describeStep(l.text, l.detail ?? '');
      group.list.append(el('p', 'step', step.title), ...step.lines.map((line) => el('p', 'result', line)));
    }
    const count = (n: number, word: string) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : '');
    group.head.textContent = [count(group.thoughts, 'thought'), count(group.tools, 'step')].filter(Boolean).join(', ');
  };
  for (const l of lines) {
    if (l.text === 'Answered direct terminal message') continue;
    // Provider and rate-limit noise stays out of the log; the fox reports it instead.
    if (/^Provider .+ failed; routing/.test(l.text) || (l.kind === 'error' && isNoise(l.text) && !l.text.startsWith('Task failed'))) continue;
    if (l.kind === 'thought' || l.kind === 'tool') { fold(l); continue; }
    if (l.kind.startsWith('reply')) { rows.push(reply(l, l.agent ? agents.get(l.agent) : undefined)); last = undefined; continue; }
    if (l.kind === 'user') { rows.push(el('p', 'user', l.text)); last = undefined; continue; }
    if (l.agent) open.delete(l.agent);
    const who = l.agent ? agents.get(l.agent) : undefined;
    const changed = l.agent !== last;
    last = l.agent;
    const next = row(l.kind + (changed ? ' first' : ''), expanded ? l.text : tidy(l), changed ? who : undefined);
    next.title = l.text;
    rows.push(next);
    if (l.agent) latest.set(l.agent, next);
  }
  return rows;
}

const since = (iso: string) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000)) + 's';
function beep(): void {
  const audio = new AudioContext(), tone = audio.createOscillator(), gain = audio.createGain();
  tone.type = 'square'; tone.frequency.value = 880; gain.gain.value = 0.05;
  tone.connect(gain).connect(audio.destination);
  tone.start(); tone.stop(audio.currentTime + 0.15); tone.onended = () => void audio.close();
}
const set = (node: HTMLElement, key: string, make: () => (Node | string)[]) => { if (node.dataset.key !== key) { node.dataset.key = key; node.replaceChildren(...make()); } };

function draw(): void {
  const agents = agentList(), models = (snap.models ?? []) as { id?: string; name?: string; displayName?: string }[];
  const modelName = (a: Agent) => { const m = models.find((x) => x.id === a.assignedModelId); return m?.displayName ?? m?.name ?? 'no model'; };
  const owner = new Map(((snap as { tasks?: { id: string; objectiveId: string | null }[] }).tasks ?? []).map((t) => [t.id, t.objectiveId ?? t.id]));
  const events: Line[] = (snap.agentLogs ?? []).filter((l) => belongs(current, owner.get((l as { taskId?: string }).taskId ?? ''))).map((l) => ({ at: Date.parse((l as { timestamp?: string }).timestamp ?? '') || 0, kind: l.kind, agent: l.agentId, detail: l.kind === 'thought' || l.kind === 'tool' ? clean(l.content ?? '') : undefined, text: clean(l.kind === 'error' && l.content && !l.summary.startsWith('Task failed') ? l.summary + ' ' + l.content : l.summary) })).reverse();
  const lines = [...events, ...current.lines].sort((a, b) => a.at - b.at).slice(-300);
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  set(log, expanded + lines.map((l) => l.at + l.text).join() + agents.map(label).join(), () => lines.length ? battle(lines) : [el('p', 'note', 'Your party is ready. Type a quest, or /help.')]);

  // Render only observed runtime state: task status, agent logs and actual inter-agent messages.
  const activeAgents = agents.filter(isThinking);
  const completedLog = (snap.agentLogs ?? []).find((entry) => entry.summary.startsWith('Completed task:'));
  const showDone = activeAgents.length === 0 && Date.now() < cheerUntil && Boolean(completedLog);
  $('thinking').hidden = activeAgents.length === 0 && !showDone;
  if (activeAgents.length) {
    thinkingLabel.textContent = activeAgents.length === 1 ? 'Agent activity · ' + label(activeAgents[0]) : 'Agent activity · ' + activeAgents.length + ' agents working';
    thinkingToggle.classList.add('is-thinking');
    thinkingToggle.classList.remove('is-done');
  } else if (showDone) {
    thinkingLabel.textContent = 'Last activity · ' + (completedLog?.summary.replace(/^Completed task:\s*/, '') ?? 'Task completed');
    thinkingToggle.classList.remove('is-thinking');
    thinkingToggle.classList.add('is-done');
  }
  if (!activeAgents.length && !showDone) {
    thinkingExpanded = false;
    thinkingToggle.setAttribute('aria-expanded', 'false');
    thinkingPanel.hidden = true;
  } else {
    thinkingPanel.hidden = !thinkingExpanded;
    if (thinkingExpanded) {
      const rows: HTMLElement[] = [];
      const messageRecords = (snap.agentMessages ?? []).slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      for (const current of activeAgents) {
        const task = (snap.tasks ?? []).find((item) => item.id === current.currentTaskId)
          ?? current.taskHistory?.find((item) => item.taskId === current.currentTaskId);
        const section = el('section', 'thinking-agent');
        const heading = el('header');
        heading.append(el('b', '', label(current) + (current.role ? ' · ' + current.role : '')));
        section.append(heading);
        section.append(el('p', 'thinking-task', current.lastAction || (task ? 'Working on: ' + task.title : 'Working on assigned task')));
        const logs = (snap.agentLogs ?? []).filter((entry) => entry.agentId === current.id && (!current.currentTaskId || !entry.taskId || entry.taskId === current.currentTaskId))
          .slice(0, 4).reverse();
        for (const entry of logs) {
          const item = el('div', 'thinking-entry');
          item.append(el('b', '', entry.kind + ' · ' + entry.summary));
          if (entry.content?.trim()) item.append(el('p', '', clean(entry.content).slice(0, 700)));
          section.append(item);
        }
        const messages = messageRecords.filter((message) => message.fromAgentId === current.id || message.toAgentId === current.id).slice(0, 4).reverse();
        for (const message of messages) {
          const from = agents.find((item) => item.id === message.fromAgentId);
          const to = message.toAgentId ? agents.find((item) => item.id === message.toAgentId) : undefined;
          const fromName = from ? label(from) : message.fromAgentId === 'terminal:user' ? 'You' : 'Agent';
          const toName = to ? label(to) : message.toAgentId === null ? 'Team' : message.toAgentId === 'terminal:user' ? 'You' : 'Agent';
          const item = el('div', 'thinking-message');
          item.append(el('b', '', fromName + ' → ' + toName + ' · ' + message.kind), el('p', '', clean(message.content).slice(0, 700)));
          section.append(item);
        }
        if (!logs.length && !messages.length) section.append(el('p', 'thinking-muted', 'Waiting for the next recorded action or message…'));
        rows.push(section);
      }
      if (showDone && completedLog) {
        const section = el('section', 'thinking-agent is-complete');
        section.append(el('b', '', 'Completed'), el('p', '', completedLog.summary.replace(/^Completed task:\\s*/, '')));
        if (completedLog.content) section.append(el('p', '', clean(completedLog.content).slice(0, 700)));
        rows.push(section);
      }
      thinkingPanel.replaceChildren(...rows);
    }
  }

  set($('party'), agents.map((a) => a.id + a.status + modelName(a)).join(), () => agents.map((a) => {
    const item = el('li', a.role ?? '');
    item.innerHTML = sprite(['.XXXX.', 'XXXXXX', 'X.XX.X', 'XXXXXX', '.X..X.'], 18);
    const text = el('div');
    const name = el('b', '', label(a));
    text.append(name);
    if (isThinking(a)) {
      const spinner = el('span', 'agent-thinking-spinner');
      spinner.title = label(a) + ' is thinking';
      spinner.setAttribute('role', 'img');
      spinner.setAttribute('aria-label', 'Thinking');
      text.append(spinner);
    } else {
      text.append(el('span', 'dot', '○'));
    }
    text.append(el('small', '', modelName(a)));
    item.append(text);
    return item;
  }));

  const agent = agents.find((a) => a.id === viewing), card = $('card');
  card.hidden = !agent;
  if (agent) {
    const task = agent.taskHistory?.find((t) => t.taskId === agent.currentTaskId);
    card.className = agent.role ?? '';
    card.replaceChildren(el('b', '', label(agent).toUpperCase()), el('p', '', `Status  ${agent.status}${task ? ' for ' + since(task.startedAt) : ''}`),
      el('p', '', 'Task    ' + (task ? clean((task as { title?: string }).title ?? task.taskId) : 'none')),
      el('p', '', 'Model   ' + modelName(agent)), el('p', '', `Tokens  ${agent.inputTokens ?? 0} in, ${agent.outputTokens ?? 0} out`),
      ...events.filter((l) => l.agent === agent.id).slice(-6).map((l) => el('p', 'detail', l.text.slice(0, 120))), el('p', 'note', 'Esc closes'));
  }

  const next = pendingList()[0], ask = $('ask');
  if (next && next.id !== seen) { seen = next.id; choice = 1; beep(); }
  ask.hidden = !next;
  if (next) ask.replaceChildren(el('p', '', clean(`Allow ${next.agentName ?? 'agent'} to: ${next.summary}${next.target ? ' · ' + next.target : ''}`)),
    ...['Allow', 'Deny'].map((text, i) => { const b = el('button', i === choice ? 'on' : '', (i === choice ? '▶ ' : '  ') + text); b.onclick = () => void submit((i ? '/deny ' : '/approve ') + next.id); return b; }));

  const total = events.filter((l) => l.text.startsWith('Completed task')).length;
  if (done >= 0 && total > done) cheerUntil = Date.now() + 3000;
  if (bridge && snap.agents) done = total;
  const { mood, say } = thought();
  set($('fox'), mood + say, () => {
    const box = el('button', mood);
    box.title = 'Click for a recap (/fox)';
    box.innerHTML = sprite(mood === 'sleep' ? FOX.map((row, y) => (y === 5 ? row.replace(/D/g, 'O') : y === 6 ? row.replace(/D/g, 'S') : row)) : FOX, 90);
    box.prepend(el('small', 'bubble', say));
    return [box];
  });
  if (atEnd) log.scrollTop = log.scrollHeight;
}

function update(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  snap = value as typeof snap;
  draw();
}

/* The shell is a real PTY on its own screen. Agents never write into it. */
const term = new Terminal({ cursorBlink: true, fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 13, scrollback: 10000, theme: { background: '#100b04', foreground: '#ffb000', cursor: '#fff1cc' } });
const fit = new FitAddon();
term.loadAddon(fit);
if (bridge) term.loadAddon(new WebLinksAddon((_e, uri) => { void bridge.openExternal(uri); }));
term.open(host);
term.onData((data) => bridge?.write('main', data));
term.onResize(({ cols, rows }) => bridge?.resize('main', cols, rows));
new ResizeObserver(() => { if (!host.hidden) fit.fit(); }).observe(host);
bridge?.onData('main', (data) => term.write(data));
bridge?.onExit('main', ({ exitCode }) => term.write(`\r\nShell exited with code ${exitCode}. Press Ctrl+\` and type /shell restart.\r\n`));
term.attachCustomKeyEventHandler((e) => {
  if (e.type !== 'keydown' || !e.ctrlKey || !e.shiftKey || !['KeyC', 'KeyV'].includes(e.code)) return true;
  if (e.code === 'KeyC') void bridge?.clipboardWrite(term.getSelection()); else void bridge?.clipboardRead().then((t) => term.paste(t));
  e.preventDefault();
  return false;
});
async function startShell(id: string): Promise<void> { await bridge!.start('main', id, term.cols, term.rows); }

window.addEventListener('keydown', (e) => {
  const inShell = !root.querySelector<HTMLElement>('#shell')!.hidden;
  if (e.ctrlKey && !inShell && (e.code === 'KeyB' || e.code === 'KeyN')) {
    e.preventDefault();
    if (e.code === 'KeyN') void createTask();
    else { const nav = root.querySelector<HTMLElement>('#tasks')!; nav.hidden = !nav.hidden; }
    return;
  }
  if (!title.hidden) { if (e.key === 'Enter') { title.hidden = true; input.focus(); } }
  else if (e.ctrlKey && e.code === 'Backquote') {
    host.hidden = !host.hidden;
    $('screen').hidden = $('dock').hidden = !host.hidden;
    if (host.hidden) input.focus(); else { fit.fit(); term.focus(); }
  } else if (e.ctrlKey && e.code === 'KeyO' && host.hidden) { expanded = !expanded; opened.clear(); log.dataset.key = ''; draw(); }
  else return;
  e.preventDefault();
  e.stopPropagation();
}, true);
$('screen').addEventListener('mouseup', () => { if (!window.getSelection()?.toString()) input.focus(); });

const today = new Date().toDateString();
try { title.hidden = localStorage.getItem('title-day') === today; localStorage.setItem('title-day', today); } catch { title.hidden = false; }

sidebar();
if (bridge) {
  // Running `agentic` in a project starts a task there.
  bridge.onOpenFolder((folder) => openTask(newTask(folder)));
  void bridge.launchFolder().then((folder) => { if (folder) openTask(newTask(folder)); });
  bridge.onAgentActivity(update);
  let warned = false;
  const load = (): void => void bridge.request('/api/state').then((value) => {
    update(value);
    if (warned) print('Connected.');
    if (snap.onboardingCompleted === false || !snap.models?.length) void bridge.getDashboardUrl().then((url) => print('Finish setup in the dashboard: ' + url));
  }).catch(() => {
    if (!warned) print('The server is slow to answer. Retrying...');
    warned = true;
    if (!snap.agents) setTimeout(load, 5000);
  });
  load();
  void bridge.getShells().then(async (shells) => {
    const shell = shells.find((s) => s.id === 'pwsh') ?? shells[0];
    if (!shell) return term.write('No supported shell was found.');
    shellId = shell.id;
    await startShell(shell.id);
  }).catch((error) => term.write('Could not start the shell: ' + String(error)));
  setInterval(draw, 1000);
}
input.focus();
echo();
draw();
