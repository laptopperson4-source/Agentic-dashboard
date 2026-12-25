import { app, BrowserWindow, dialog, ipcMain, clipboard, nativeImage, shell } from 'electron';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import * as pty from '@seydx/node-pty';
import type { IPty } from '@seydx/node-pty';
import { isTerminalApiRouteAllowed } from '../shared/terminal-api-routes.ts';

process.env.AGENTIC_TERMINAL_SESSION = '1';

type ShellDefinition = { id: string; label: string; executable: string; args: string[] };
let windowRef: BrowserWindow | null = null;
const terminalProcesses = new Map<string, IPty>();
let latestAgentSnapshot: unknown = null;
let agentEventsAbort: AbortController | null = null;

function getAgentEventsUrl(): string {
  const configured = (process.env.AGENTIC_URL || '').trim();
  const base = configured || ('http://127.0.0.1:' + (process.env.PORT || '7331'));
  return new URL('/api/events', base).toString();
}

async function streamAgentEvents(signal: AbortSignal): Promise<void> {
  const headers: Record<string, string> = { Accept: 'text/event-stream' };
  const token = process.env.AGENTIC_API_TOKEN?.trim();
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await fetch(getAgentEventsUrl(), { headers, signal });
  if (!response.ok || !response.body) throw new Error('Agent activity stream returned HTTP ' + response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        let eventName = '';
        const dataLines: string[] = [];
        for (const line of frame.split(/\r?\n/)) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
        }
        if ((eventName !== 'init' && eventName !== 'state:updated') || dataLines.length === 0) continue;
        try {
          latestAgentSnapshot = JSON.parse(dataLines.join('\n')) as unknown;
          windowRef?.webContents.send('agentic:activity', latestAgentSnapshot);
        } catch (error) {
          console.warn('[Agentic Terminal] Ignored malformed activity snapshot:', error);
        }
      }
    }
  } finally { reader.releaseLock(); }
}

async function runAgentEventStream(): Promise<void> {
  if (agentEventsAbort) return;
  const controller = new AbortController();
  agentEventsAbort = controller;
  while (!controller.signal.aborted) {
    try { await streamAgentEvents(controller.signal); }
    catch (error) {
      if (!controller.signal.aborted) console.info('[Agentic Terminal] Agent activity stream unavailable; retrying:', error instanceof Error ? error.message : String(error));
    }
    if (!controller.signal.aborted) await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  if (agentEventsAbort === controller) agentEventsAbort = null;
}

function stopAgentEventStream(): void { agentEventsAbort?.abort(); agentEventsAbort = null; }

function focusTerminalWindow(): void {
  if (!windowRef || windowRef.isDestroyed()) return;
  if (windowRef.isMinimized()) windowRef.restore();
  windowRef.show();
  windowRef.focus();
}

function isAvailable(executable: string): boolean {
  const lookup = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [executable], {
    encoding: 'utf8', windowsHide: true,
  });
  return lookup.status === 0 && Boolean(lookup.stdout?.trim());
}

function getShells(): ShellDefinition[] {
  const candidates: ShellDefinition[] = process.platform === 'win32'
    ? [
        { id: 'pwsh', label: 'PowerShell 7', executable: 'pwsh.exe', args: ['-NoLogo', '-NoExit', '-Command', 'Import-Module PSReadLine -ErrorAction SilentlyContinue; if (Get-Module PSReadLine) { Set-PSReadLineOption -Colors @{ Command = "#F5A623"; Parameter = "#F5A623"; Operator = "#F5A623"; Variable = "#F5A623"; String = "#F5A623"; Number = "#F5A623"; Type = "#F5A623"; Keyword = "#F5A623"; Default = "#F5A623"; Comment = "#8994A3" } }; function global:prompt { Write-Host "AGENTIC> " -NoNewline -ForegroundColor Yellow; return " " }'] },
        { id: 'powershell', label: 'Windows PowerShell', executable: 'powershell.exe', args: ['-NoLogo', '-NoExit', '-Command', 'Import-Module PSReadLine -ErrorAction SilentlyContinue; if (Get-Module PSReadLine) { Set-PSReadLineOption -Colors @{ Command = "#F5A623"; Parameter = "#F5A623"; Operator = "#F5A623"; Variable = "#F5A623"; String = "#F5A623"; Number = "#F5A623"; Type = "#F5A623"; Keyword = "#F5A623"; Default = "#F5A623"; Comment = "#8994A3" } }; function global:prompt { Write-Host "AGENTIC> " -NoNewline -ForegroundColor Yellow; return " " }'] },
        { id: 'cmd', label: 'Command Prompt', executable: 'cmd.exe', args: ['/Q', '/K', 'prompt AGENTIC$G'] },
        { id: 'git-bash', label: 'Git Bash', executable: 'bash.exe', args: ['--login', '-i'] },
        { id: 'wsl', label: 'Windows Subsystem for Linux', executable: 'wsl.exe', args: [] },
      ]
    : [
        { id: 'bash', label: 'Bash', executable: 'bash', args: ['--login', '-i'] },
        { id: 'zsh', label: 'Zsh', executable: 'zsh', args: ['-l'] },
        { id: 'fish', label: 'Fish', executable: 'fish', args: ['-l'] },
        { id: 'sh', label: 'POSIX shell', executable: 'sh', args: [] },
      ];
  return candidates.filter((shell) => isAvailable(shell.executable));
}

function getInitialDirectory(): string {
  const requested = process.env.AGENTIC_WORKDIR;
  const candidate = requested ? path.resolve(requested) : app.getPath('home');
  return fs.existsSync(candidate) && fs.statSync(candidate).isDirectory() ? candidate : os.homedir();
}

function getProjectRoot(startDirectory: string): string {
  const result = spawnSync('git', ['-C', startDirectory, 'rev-parse', '--show-toplevel'], {
    encoding: 'utf8', windowsHide: true,
  });
  const root = result.status === 0 ? result.stdout?.trim() : '';
  return root && fs.existsSync(root) && fs.statSync(root).isDirectory() ? root : startDirectory;
}

function ensureAgenticWorkspace(projectRoot: string): void {
  const ensureDirectory = (directory: string) => {
    try {
      const stat = fs.lstatSync(directory);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error('Agentic workspace directory must be a real directory inside the project: ' + path.relative(projectRoot, directory));
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      fs.mkdirSync(directory);
    }
  };
  const agenticDirectory = path.join(projectRoot, '.agentic');
  ensureDirectory(agenticDirectory);
  for (const child of ['artifacts', 'scratch', 'handoffs']) ensureDirectory(path.join(agenticDirectory, child));

  const gitignorePath = path.join(projectRoot, '.gitignore');
  let current = '';
  try {
    const stat = fs.lstatSync(gitignorePath);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Project .gitignore must be a regular file; refusing to follow a link.');
    current = fs.readFileSync(gitignorePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const hasRule = current.split(/\r?\n/).some((line) => {
    const rule = line.trim().replace(/^\*\*\//, '').replace(/^\//, '').replace(/\/$/, '');
    return rule === '.agentic';
  });
  if (!hasRule) {
    const separator = current.length === 0 || current.endsWith('\n') ? '' : '\n';
    fs.appendFileSync(gitignorePath, separator + '.agentic/\n', 'utf8');
  }
}

function stopTerminal(terminalId = 'main'): void {
  const child = terminalProcesses.get(terminalId);
  if (!child) return;
  try { child.kill(); } finally { terminalProcesses.delete(terminalId); }
}
function stopAllTerminals(): void { for (const id of [...terminalProcesses.keys()]) stopTerminal(id); }

function createWindow(): void {
  const iconDataPath = path.join(app.getAppPath(), 'src', 'renderer', 'favicon.png.b64');
  let appIcon = nativeImage.createEmpty();
  try {
    const iconBase64 = fs.readFileSync(iconDataPath, 'utf8').trim();
    if (iconBase64) appIcon = nativeImage.createFromBuffer(Buffer.from(iconBase64, 'base64'));
  } catch (error) {
    console.warn('[Agentic Terminal] Could not load the Agentic Site window icon:', error);
  }
  windowRef = new BrowserWindow({
    width: 1360, height: 860, minWidth: 820, minHeight: 560,
    title: 'Agentic Terminal', backgroundColor: '#100b04', autoHideMenuBar: true,
    // No title bar: only the window buttons remain, tinted to match the terminal.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#100b04', symbolColor: '#ffb000', height: 32 },
    ...(appIcon.isEmpty() ? {} : { icon: appIcon }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });

  const preloadPath = path.join(__dirname, '../preload/index.cjs');
  if (!fs.existsSync(preloadPath)) {
    console.error('[Agentic Terminal] Preload bundle is missing:', preloadPath);
  }

  windowRef.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('[Agentic Terminal] Renderer failed to load:', {
      errorCode, errorDescription, validatedURL,
    });
  });
  windowRef.webContents.on('render-process-gone', (_event, details) => {
    console.error('[Agentic Terminal] Renderer process exited:', details);
  });
  windowRef.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      console.error('[Agentic Terminal] Renderer console error:', { message, line, sourceId });
    }
  });

  const load = process.env.ELECTRON_RENDERER_URL
    ? windowRef.loadURL(process.env.ELECTRON_RENDERER_URL)
    : windowRef.loadFile(path.join(__dirname, '../renderer/index.html'));
  void load.catch((error: unknown) => {
    console.error('[Agentic Terminal] Could not load renderer document:', error);
  });

  windowRef.on('closed', () => { stopAllTerminals(); windowRef = null; });
}

ipcMain.handle('terminal:shells', () => getShells());
ipcMain.handle('app:dashboard-url', () => process.env.AGENTIC_DASHBOARD_URL || ('http://127.0.0.1:' + (process.env.PORT || '7331')));
ipcMain.handle('app:open-external', async (_event, value: string) => {
  if (typeof value !== 'string') throw new Error('A valid web URL is required.');
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only HTTP and HTTPS links can be opened externally.');
  await shell.openExternal(url.toString());
});
ipcMain.handle('terminal:clipboard:read', () => clipboard.readText());
ipcMain.handle('terminal:clipboard:write', (_event, value: string) => { if (typeof value === 'string') clipboard.writeText(value); });
ipcMain.handle('agentic:activity:get', () => latestAgentSnapshot);
ipcMain.handle('agentic:request', async (_event, requestPath: string, method = 'GET', body?: unknown) => {
  if (typeof requestPath !== 'string' || !isTerminalApiRouteAllowed(requestPath)) throw new Error('This Agentic terminal API route is not permitted.');
  if (method !== 'GET' && method !== 'POST') throw new Error('Unsupported Agentic terminal request method.');
  const headers: Record<string, string> = { Accept: 'application/json' };
  const token = process.env.AGENTIC_API_TOKEN?.trim();
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method === 'POST' && process.env.AGENTIC_WORKDIR && /^\/api\/(objectives|tasks|terminal\/do)$/.test(requestPath)) {
    body = { projectRoot: process.env.AGENTIC_WORKDIR, ...(body as object) };
  }
  const response = await fetch(new URL(requestPath, getAgentEventsUrl()), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(/^\/api\/(terminal\/(chat|do)|objectives)/.test(requestPath) ? 660000 : 60000) });
  const payload = await response.json().catch(() => null) as unknown;
  if (!response.ok) {
    const message = payload && typeof payload === 'object' && 'error' in payload ? String((payload as { error: unknown }).error) : 'HTTP ' + response.status;
    throw new Error(message);
  }
  return payload;
});
ipcMain.handle('terminal:start', (_event, terminalId: string, shellId: string, cols: number, rows: number) => {
  if (terminalId !== 'main' && terminalId !== 'drawer') throw new Error('Unknown terminal pane.');
  const shell = getShells().find((item) => item.id === shellId);
  if (!shell) throw new Error('The selected shell is not available on this device.');
  stopTerminal(terminalId);
  const cwd = getInitialDirectory();
  ensureAgenticWorkspace(getProjectRoot(cwd));
  const child = pty.spawn(shell.executable, shell.args, {
    name: 'xterm-256color', cols: Math.max(20, Math.min(500, Math.floor(cols || 100))),
    rows: Math.max(5, Math.min(300, Math.floor(rows || 30))), cwd,
    env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>,
    useConpty: process.platform === 'win32',
  });
  terminalProcesses.set(terminalId, child);
  child.onData((data) => windowRef?.webContents.send('terminal:data', { terminalId, data }));
  child.onExit(({ exitCode, signal }) => {
    windowRef?.webContents.send('terminal:exit', { terminalId, exitCode, signal });
    if (terminalProcesses.get(terminalId) === child) terminalProcesses.delete(terminalId);
  });
  return { shell: shell.id, cwd };
});
ipcMain.on('terminal:write', (_event, terminalId: string, data: string) => { const child = terminalProcesses.get(terminalId); if (typeof data === 'string' && child) child.write(data); });
ipcMain.on('terminal:resize', (_event, terminalId: string, cols: number, rows: number) => {
  const child = terminalProcesses.get(terminalId); if (!child) return;
  child.resize(Math.max(20, Math.min(500, Math.floor(cols || 100))), Math.max(5, Math.min(300, Math.floor(rows || 30))));
});
ipcMain.on('terminal:kill', (_event, terminalId: string) => stopTerminal(terminalId));

// Prevent duplicate Agentic Terminal windows and duplicate PTY ownership when the
// CLI is launched repeatedly. A second launch focuses the existing terminal.
ipcMain.handle('app:launch-folder', () => process.env.AGENTIC_WORKDIR ?? '');
ipcMain.handle('app:pick-folder', async (_event, start?: string) => {
  const result = await dialog.showOpenDialog(windowRef!, { title: 'Folder for this task', defaultPath: start || process.env.AGENTIC_WORKDIR, properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? '' : result.filePaths[0];
});

const hasSingleInstanceLock = app.requestSingleInstanceLock({ folder: process.env.AGENTIC_WORKDIR ?? '' });
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, _argv, _cwd, data) => {
    focusTerminalWindow();
    // `agentic` run in another project: open a task for that folder here.
    const folder = (data as { folder?: string } | undefined)?.folder;
    if (folder) windowRef?.webContents.send('app:open-folder', folder);
  });
  app.whenReady().then(() => {
    createWindow();
    void runAgentEventStream();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else focusTerminalWindow();
    });
  });
  app.on('before-quit', () => { stopAgentEventStream(); stopAllTerminals(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
