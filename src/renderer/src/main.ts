import './style.css';
import '@xterm/xterm/css/xterm.css';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { runSlashCommand } from './terminal-commands.ts';
import type { AgentActivitySnapshot } from './terminal-activity.ts';

type Line = { at: number; kind: string; text: string };
type Pane = { el: HTMLElement; log: HTMLElement; state: HTMLElement; ask: HTMLElement; input: HTMLTextAreaElement; local: Line[] };

const bridge = window.agenticTerminal;
const root = document.querySelector<HTMLDivElement>('#app')!;
const panes = new Map<string, Pane>();
let snap: AgentActivitySnapshot & { onboardingCompleted?: boolean } = {};
let shellId = '';

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = cls;
  element.textContent = text;
  return element;
}
const clean = (value: string) => value.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '');

/* Fox pet */
const FOX = ['..O.......O', '.OOO.....OOO', '.OSOO...OOSO', '.OOOOOOOOOOO', 'OOOOOOOOOOOOO', 'OODOOOOOOODOO..WW', 'OODOOOOOOODOO..WW', 'WWWWOOOOOWWWW..OOO', '.WWWWWDWWWWW...OOO', '..WWWWWWWWW...OOO', '...OOWWWOO...OOO', '...OOWWWOOOOOOO', '...OOOOOOOOOOO', '...SS...SS'];
const COLORS: Record<string, string> = { O: '#f5a623', W: '#f4efe6', D: '#0c0c0c', S: '#b5701a' };
const fox = '<svg viewBox="0 0 18 14" width="36" height="28" shape-rendering="crispEdges" aria-hidden="true">'
  + FOX.map((row, y) => [...row].map((c, x) => COLORS[c] ? `<rect x="${x}" y="${y}" width="1.05" height="1.05" fill="${COLORS[c]}"/>` : '').join('')).join('') + '</svg>';

root.innerHTML = `<header class="top">${fox}<strong>Agentic</strong><span id="cwd"></span><span class="grow"></span><span id="summary" role="status">connecting</span><button id="setup" hidden>Set up dashboard</button></header>
<main id="grid"></main>
<footer><label for="team">team &gt;</label><textarea id="team" rows="1" placeholder="Give the team a task, or type /help"></textarea><span>Alt+1–8 focus · Alt+Z zoom · Alt+A/D allow/deny</span></footer>`;
const grid = root.querySelector<HTMLElement>('#grid')!;
const team = root.querySelector<HTMLTextAreaElement>('#team')!;

function brief(text: string): string {
  const message = /"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)?.[1];
  const out = message ? text.slice(0, text.indexOf('{')).replace(/Provider returned /, '') + message : text;
  return out.length > 160 ? out.slice(0, 159) + '…' : out;
}

function condense(lines: Line[]): Line[] {
  const out: Line[] = [];
  let failed = 0;
  for (const line of lines) {
    if (/^Provider .+ failed; routing/.test(line.text)) {
      const text = '↻ ' + (++failed) + (failed === 1 ? ' model' : ' models') + ' failed, trying another';
      if (failed > 1) out.pop();
      out.push({ ...line, kind: 'note', text });
    } else {
      failed = 0;
      out.push(line.kind === 'error' ? { ...line, text: brief(line.text) } : line);
    }
  }
  return out;
}

function print(id: string, text: string, kind = 'note'): void {
  const pane = panes.get(id) ?? [...panes.values()][0];
  if (!pane) return;
  pane.local.push({ at: Date.now(), kind, text: clean(text) });
  pane.local.splice(0, pane.local.length - 200);
  draw();
}

async function submit(id: string, raw: string): Promise<void> {
  if (!bridge) return;
  const isTeam = id === 'team';
  const target = isTeam ? [...panes.keys()][0] : id;
  print(target, '> ' + raw, 'user');
  try {
    if (raw.startsWith('/') || raw.startsWith('@')) {
      await runSlashCommand(raw, {
        bridge, startShell, getMainShellId: () => shellId,
        printLine: (value = '') => print(target, value),
        printCommandError: (error) => print(target, String(error), 'error'),
        currentSnapshot: () => snap,
        consumeAgentActivity: update,
      });
    } else if (isTeam) {
      await bridge.request('/api/objectives', 'POST', { title: raw.slice(0, 180), description: raw.slice(0, 3000) });
      print(target, 'Task sent to the team.');
    } else {
      const result = await bridge.request('/api/terminal/chat', 'POST', { agentId: id, message: raw }) as { answers?: Array<{ answer: string; ok: boolean; error?: string }> };
      for (const answer of result.answers ?? []) print(id, answer.ok ? answer.answer : answer.error ?? 'No answer.', answer.ok ? 'message' : 'error');
    }
  } catch (error) { print(target, error instanceof Error ? error.message : String(error), 'error'); }
}

function wireInput(input: HTMLTextAreaElement, id: string): void {
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    const raw = input.value.trim();
    if (!raw) return;
    input.value = '';
    void submit(id, raw);
  });
}
wireInput(team, 'team');

function createPane(id: string, name: string, role: string): Pane {
  const el = node('section', 'pane ' + role);
  el.setAttribute('aria-label', name);
  const head = node('h2', '', name.replace(/-[0-9a-f]{4,}$/, ''));
  head.title = name;
  const state = node('small');
  head.append(state);
  const log = node('div', 'log');
  const ask = node('div', 'ask');
  const input = node('textarea');
  input.rows = 1;
  input.placeholder = 'chat';
  input.setAttribute('aria-label', 'Message ' + name);
  const prompt = node('label', 'prompt', '>');
  prompt.append(input);
  el.append(head, log, ask, prompt);
  wireInput(input, id);
  const pane = { el, log, state, ask, input, local: [] };
  panes.set(id, pane);
  grid.insertBefore(el, shellPane);
  return pane;
}

/* Shell pane: a real PTY. Agents never write here and every ordinary key reaches it. */
const shellPane = node('section', 'pane shell');
shellPane.setAttribute('aria-label', 'Shell');
const host = node('div', 'log');
shellPane.append(node('h2', '', 'Shell'), host);
grid.append(shellPane);
const term = new Terminal({ cursorBlink: true, fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 13, scrollback: 10000, theme: { background: '#0c0c0c', foreground: '#e5e9f0', cursor: '#f5a623' } });
const fit = new FitAddon();
term.loadAddon(fit);
if (bridge) term.loadAddon(new WebLinksAddon((_e, uri) => { void bridge.openExternal(uri); }));
term.open(host);
term.onData((data) => bridge?.write('main', data));
term.onResize(({ cols, rows }) => bridge?.resize('main', cols, rows));
new ResizeObserver(() => { try { fit.fit(); } catch { /* hidden while zoomed */ } }).observe(host);
bridge?.onData('main', (data) => term.write(data));
bridge?.onExit('main', ({ exitCode }) => term.write(`\r\nShell exited with code ${exitCode}. Type /shell restart below.\r\n`));

async function startShell(id: string): Promise<void> {
  const started = await bridge!.start('main', id, term.cols, term.rows);
  root.querySelector('#cwd')!.textContent = started.cwd;
}

const since = (iso: string) => { const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };

function draw(): void {
  const agents = (snap.agents ?? []).filter((a) => a.status !== 'retiring');
  const pending = (snap.pendingApprovals ?? []).filter((a) => a.status === 'pending');
  let working = 0;
  for (const [id, pane] of panes) if (!agents.some((a) => a.id === id)) { pane.el.remove(); panes.delete(id); }
  agents.forEach((agent, index) => {
    const pane = panes.get(agent.id) ?? createPane(agent.id, agent.name, agent.role ?? '');
    const task = agent.taskHistory?.find((t) => t.taskId === agent.currentTaskId);
    const busy = !['idle', 'offline'].includes(agent.status);
    if (busy) working++;
    pane.state.textContent = busy ? agent.status + (task ? ' ' + since(task.startedAt) : '') : agent.status;
    const logs = (snap.agentLogs ?? []).filter((l) => l.agentId === agent.id && l.kind !== 'thought')
      .map((l) => ({ at: Date.parse((l as { createdAt?: string }).createdAt ?? '') || 0, kind: l.kind, text: clean(l.kind === 'error' && l.content ? l.summary + '\n' + l.content : l.summary) }));
    const lines = condense([...logs, ...pane.local].sort((a, b) => a.at - b.at)).slice(-100);
    const key = lines.map((l) => l.at + l.text).join();
    if (pane.log.dataset.key !== key) {
      const atEnd = pane.log.scrollHeight - pane.log.scrollTop - pane.log.clientHeight < 30;
      pane.log.dataset.key = key;
      pane.log.replaceChildren(...(lines.length ? lines.map((l) => node('p', l.kind, l.text)) : [node('p', 'note', 'Waiting for a task.')]));
      if (atEnd) pane.log.scrollTop = pane.log.scrollHeight;
    }
    // Approvals without a matching agent land on the first panel so none are hidden.
    const mine = pending.filter((p) => p.agentName === agent.name || (index === 0 && !agents.some((a) => a.name === p.agentName)));
    pane.el.classList.toggle('needs', mine.length > 0);
    const askKey = mine.map((p) => p.id).join();
    if (pane.ask.dataset.key !== askKey) {
      pane.ask.dataset.key = askKey;
      pane.ask.replaceChildren(...mine.slice(0, 1).flatMap((p) => {
        const allow = node('button', 'allow', '[Alt+A] allow');
        const deny = node('button', 'deny', '[Alt+D] deny');
        allow.onclick = () => void submit(agent.id, '/approve ' + p.id);
        deny.onclick = () => void submit(agent.id, '/deny ' + p.id);
        return [node('p', '', clean(p.summary + (p.target ? ' · ' + p.target : ''))), allow, deny];
      }));
    }
  });
  grid.style.setProperty('--cols', String(Math.max(2, Math.ceil(grid.children.length / 2))));
  root.querySelector('#summary')!.textContent = pending.length ? pending.length + ' need approval' : working + ' working';
  root.querySelector<HTMLElement>('#setup')!.hidden = snap.onboardingCompleted !== false && Boolean(snap.models?.length);
}

function update(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  snap = value as typeof snap;
  draw();
}

window.addEventListener('keydown', (event) => {
  if (!event.altKey || event.ctrlKey) return;
  const all = [...grid.children] as HTMLElement[];
  const current = all.find((p) => p.contains(document.activeElement));
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
  if (digit) {
    const next = all[Number(digit) - 1];
    if (!next) return;
    if (grid.classList.contains('zoomed')) { all.forEach((p) => p.classList.toggle('zoom', p === next)); }
    if (next === shellPane) term.focus(); else next.querySelector('textarea')?.focus();
  } else if (event.code === 'KeyZ' && current) {
    const on = grid.classList.toggle('zoomed');
    all.forEach((p) => p.classList.toggle('zoom', on && p === current));
  } else if (event.code === 'KeyA' || event.code === 'KeyD') {
    const asking = current?.querySelector('.ask button') ? current : all.find((p) => p.classList.contains('needs'));
    const button = asking?.querySelector<HTMLButtonElement>(event.code === 'KeyA' ? '.allow' : '.deny');
    if (!button) return;
    button.click();
  } else return;
  event.preventDefault();
  event.stopPropagation();
}, true);
term.attachCustomKeyEventHandler((event) => {
  if (event.type === 'keydown' && event.ctrlKey && event.shiftKey && event.code === 'KeyC') { void bridge?.clipboardWrite(term.getSelection()); event.preventDefault(); return false; }
  if (event.type === 'keydown' && event.ctrlKey && event.shiftKey && event.code === 'KeyV') { void bridge?.clipboardRead().then((text) => term.paste(text)); event.preventDefault(); return false; }
  return true;
});

if (bridge) {
  root.querySelector<HTMLButtonElement>('#setup')!.onclick = () => void bridge.getDashboardUrl().then(bridge.openExternal);
  bridge.onAgentActivity(update);
  void bridge.request('/api/state').then(update).catch((error) => { root.querySelector('#summary')!.textContent = 'Server unreachable: ' + String(error); });
  void bridge.getShells().then(async (shells) => {
    const shell = shells.find((s) => s.id === 'pwsh') ?? shells[0];
    if (!shell) return term.write('No supported shell was found.');
    shellId = shell.id;
    await startShell(shell.id);
  }).catch((error) => term.write('Could not start the shell: ' + String(error)));
  setInterval(draw, 1000);
}
team.focus();
