import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('agenticTerminal', {
  getShells: () => ipcRenderer.invoke('terminal:shells'),
  clipboardRead: () => ipcRenderer.invoke('terminal:clipboard:read') as Promise<string>,
  clipboardWrite: (value: string) => ipcRenderer.invoke('terminal:clipboard:write', value),
  getAgentActivity: () => ipcRenderer.invoke('agentic:activity:get'),
  request: (path: string, method?: string, body?: unknown) => ipcRenderer.invoke('agentic:request', path, method, body),
  onAgentActivity: (callback: (snapshot: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: unknown) => callback(snapshot);
    ipcRenderer.on('agentic:activity', listener);
    return () => ipcRenderer.removeListener('agentic:activity', listener);
  },
  start: (shellId: string, cols: number, rows: number) => ipcRenderer.invoke('terminal:start', shellId, cols, rows),
  write: (data: string) => ipcRenderer.send('terminal:write', data),
  resize: (cols: number, rows: number) => ipcRenderer.send('terminal:resize', cols, rows),
  kill: () => ipcRenderer.send('terminal:kill'),
  onData: (callback: (data: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: string) => callback(data);
    ipcRenderer.on('terminal:data', listener);
    return () => ipcRenderer.removeListener('terminal:data', listener);
  },
  onExit: (callback: (result: { exitCode: number; signal?: number }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, result: { exitCode: number; signal?: number }) => callback(result);
    ipcRenderer.on('terminal:exit', listener);
    return () => ipcRenderer.removeListener('terminal:exit', listener);
  },
});

export type AgenticTerminalApi = {
  getAgentActivity(): Promise<unknown>;
  request(path: string, method?: string, body?: unknown): Promise<unknown>;
  onAgentActivity(callback: (snapshot: unknown) => void): () => void;
  clipboardRead(): Promise<string>;
  clipboardWrite(value: string): Promise<void>;
  getShells(): Promise<Array<{ id: string; label: string }>>;
  start(shellId: string, cols: number, rows: number): Promise<{ shell: string; cwd: string }>;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(callback: (data: string) => void): () => void;
  onExit(callback: (result: { exitCode: number; signal?: number }) => void): () => void;
};
