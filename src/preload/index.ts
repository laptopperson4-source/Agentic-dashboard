import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('agenticTerminal', {
  getShells: () => ipcRenderer.invoke('terminal:shells'),
  clipboardRead: () => ipcRenderer.invoke('terminal:clipboard:read') as Promise<string>,
  clipboardWrite: (value: string) => ipcRenderer.invoke('terminal:clipboard:write', value),
  getAgentActivity: () => ipcRenderer.invoke('agentic:activity:get'),
  listArtifacts: () => ipcRenderer.invoke('artifacts:list') as Promise<Array<{ name: string; relativePath: string; size: number; modifiedAt: string }>>,
  readArtifact: (relativePath: string) => ipcRenderer.invoke('artifacts:read', relativePath) as Promise<string>,
  onArtifactChanged: (callback: (filename: string | null) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, filename: string | null) => callback(filename);
    ipcRenderer.on('artifacts:changed', listener);
    return () => ipcRenderer.removeListener('artifacts:changed', listener);
  },
  request: (path: string, method?: string, body?: unknown) => ipcRenderer.invoke('agentic:request', path, method, body),
  onAgentActivity: (callback: (snapshot: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: unknown) => callback(snapshot);
    ipcRenderer.on('agentic:activity', listener);
    return () => ipcRenderer.removeListener('agentic:activity', listener);
  },
  start: (terminalId: 'main' | 'drawer', shellId: string, cols: number, rows: number) => ipcRenderer.invoke('terminal:start', terminalId, shellId, cols, rows),
  write: (terminalId: 'main' | 'drawer', data: string) => ipcRenderer.send('terminal:write', terminalId, data),
  resize: (terminalId: 'main' | 'drawer', cols: number, rows: number) => ipcRenderer.send('terminal:resize', terminalId, cols, rows),
  kill: (terminalId: 'main' | 'drawer') => ipcRenderer.send('terminal:kill', terminalId),
  onData: (terminalId: 'main' | 'drawer', callback: (data: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { terminalId: string; data: string }) => { if (payload.terminalId === terminalId) callback(payload.data); };
    ipcRenderer.on('terminal:data', listener);
    return () => ipcRenderer.removeListener('terminal:data', listener);
  },
  onExit: (terminalId: 'main' | 'drawer', callback: (result: { exitCode: number; signal?: number }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { terminalId: string; exitCode: number; signal?: number }) => { if (payload.terminalId === terminalId) callback(payload); };
    ipcRenderer.on('terminal:exit', listener);
    return () => ipcRenderer.removeListener('terminal:exit', listener);
  },
});

export type AgenticTerminalApi = {
  getAgentActivity(): Promise<unknown>;
  listArtifacts(): Promise<Array<{ name: string; relativePath: string; size: number; modifiedAt: string }>>;
  readArtifact(relativePath: string): Promise<string>;
  onArtifactChanged(callback: (filename: string | null) => void): () => void;
  request(path: string, method?: string, body?: unknown): Promise<unknown>;
  onAgentActivity(callback: (snapshot: unknown) => void): () => void;
  clipboardRead(): Promise<string>;
  clipboardWrite(value: string): Promise<void>;
  getShells(): Promise<Array<{ id: string; label: string }>>;
start(terminalId: 'main' | 'drawer', shellId: string, cols: number, rows: number): Promise<{ shell: string; cwd: string }>;
  write(terminalId: 'main' | 'drawer', data: string): void;
  resize(terminalId: 'main' | 'drawer', cols: number, rows: number): void;
  kill(terminalId: 'main' | 'drawer'): void;
  onData(terminalId: 'main' | 'drawer', callback: (data: string) => void): () => void;
  onExit(terminalId: 'main' | 'drawer', callback: (result: { exitCode: number; signal?: number }) => void): () => void;
};
