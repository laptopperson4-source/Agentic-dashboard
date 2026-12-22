export {};

declare global {
  interface Window {
    agenticTerminal: {
      clipboardRead(): Promise<string>;
      clipboardWrite(value: string): Promise<void>;
      getShells(): Promise<Array<{ id: string; label: string }>>;
      getAgentActivity(): Promise<unknown>;
      listArtifacts(): Promise<Array<{ name: string; relativePath: string; size: number; modifiedAt: string }>>;
      readArtifact(relativePath: string): Promise<string>;
      onArtifactChanged(callback: (filename: string | null) => void): () => void;
      request(path: string, method?: string, body?: unknown): Promise<unknown>;
      onAgentActivity(callback: (snapshot: unknown) => void): () => void;
      start(terminalId: 'main' | 'drawer', shellId: string, cols: number, rows: number): Promise<{ shell: string; cwd: string }>;
        write(terminalId: 'main' | 'drawer', data: string): void;
        resize(terminalId: 'main' | 'drawer', cols: number, rows: number): void;
        kill(terminalId: 'main' | 'drawer'): void;
        onData(terminalId: 'main' | 'drawer', callback: (data: string) => void): () => void;
        onExit(terminalId: 'main' | 'drawer', callback: (result: { exitCode: number; signal?: number }) => void): () => void;
    };
  }
}
