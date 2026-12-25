/** Sidebar tasks: each keeps its own screen, folder and follow-ups. Saved in this browser profile. */
export type Entry = { at: number; kind: string; text: string; agent?: string; model?: string; name?: string };
export type Task = { id: string; title: string; folder: string; cwd: string; lastFile: string; objectives: string[]; lines: Entry[]; archived: boolean; created: number };
export const EARLIER = 'earlier';
type Saved = { tasks: Task[]; removed: string[] };

const load = (): Saved => {
  try { const saved = JSON.parse(localStorage.getItem('tasks') ?? '') as Saved; if (Array.isArray(saved.tasks)) return saved; } catch { /* first run */ }
  return { tasks: [{ id: EARLIER, title: 'Earlier', folder: '', cwd: '', lastFile: '', objectives: [], lines: [], archived: true, created: 0 }], removed: [] };
};
export const saved = load();
export function save(): void {
  try { localStorage.setItem('tasks', JSON.stringify(saved)); } catch { /* storage full or blocked: tasks last until the window closes */ }
}

export function newTask(folder: string): Task {
  const empty = saved.tasks.find((t) => t.id !== EARLIER && !t.archived && !t.lines.length && t.folder === folder);
  if (empty) return empty;
  const task: Task = { id: Date.now().toString(36) + Math.random().toString(36).slice(2), title: 'New task', folder, cwd: '', lastFile: '', objectives: [], lines: [], archived: false, created: Date.now() };
  saved.tasks.push(task);
  save();
  return task;
}

export function removeTask(task: Task): void {
  saved.removed.push(...task.objectives);
  saved.tasks.splice(saved.tasks.indexOf(task), 1);
  save();
}

/** "Earlier" shows whatever no task owns, so history from before the sidebar is not lost. */
export function belongs(task: Task, objective: string | undefined): boolean {
  if (task.id !== EARLIER) return Boolean(objective) && task.objectives.includes(objective!);
  return !objective || (!saved.removed.includes(objective) && !saved.tasks.some((t) => t.objectives.includes(objective)));
}

/** Short memory for a follow-up: the first request, the latest ones and the latest results. */
export function memory(task: Task, results: string[]): string {
  const asked = task.lines.filter((l) => l.kind === 'user').map((l) => l.text.replace(/^> /, ''));
  if (!asked.length) return '';
  const recent = asked.length > 4 ? [asked[0], ...asked.slice(-3)] : asked;
  return ['Earlier in this task the user asked:', ...recent.map((a) => '- ' + a.slice(0, 200)), ...results.slice(-3).map((r) => 'Result: ' + r.slice(0, 250)), '', 'New request:', ''].join('\n');
}

export function renderSidebar(box: HTMLElement, current: Task, showArchived: boolean, act: { open(t: Task): void; create(): void; toggle(): void; refresh(): void }): void {
  const button = (text: string, label: string, run: () => void, cls = '') => {
    const b = document.createElement('button');
    b.textContent = text; b.title = label; b.setAttribute('aria-label', label); b.className = cls; b.onclick = run;
    return b;
  };
  const row = (t: Task) => {
    const li = document.createElement('li');
    const del = button('✕', 'Delete chat', () => {
      li.replaceChildren('Delete chat? ', button('yes', 'Confirm delete', () => { removeTask(t); act.refresh(); }), button('no', 'Keep chat', act.refresh));
    });
    li.append(button(t.title, t.folder || t.title, () => act.open(t), t === current ? 'name on' : 'name'),
      button(t.archived ? '↩' : '▫', t.archived ? 'Bring back' : 'Archive', () => { t.archived = !t.archived; save(); act.refresh(); }));
    if (t.id !== EARLIER) li.append(del);
    return li;
  };
  const list = document.createElement('ul');
  const newest = [...saved.tasks].sort((a, b) => b.created - a.created);
  list.append(...newest.filter((t) => !t.archived).map(row));
  const archived = newest.filter((t) => t.archived);
  if (showArchived) list.append(...archived.map(row));
  box.replaceChildren(button('+ New task', 'New task (Ctrl+N)', act.create, 'new'), list,
    button(`${showArchived ? '▾' : '▸'} Archived (${archived.length})`, 'Show archived tasks', act.toggle));
}
