export {};

declare global {
  interface Window {
    agenticTerminal: {
      clipboardRead(): Promise<string>;
      clipboardWrite(value: string): Promise<void>;
      getShells(): Promise<Array<{ id: string; label: string }>>;
      getAgentActivity(): Promise<unknown>;
      request(path: string, method?: string, body?: unknown): Promise<unknown>;
      onAgentActivity(callback: (snapshot: unknown) => void): () => void;
      start(shellId: string, cols: number, rows: number): Promise<{ shell: string; cwd: string }>;
      write(data: string): void;
      resize(cols: number, rows: number): void;
      kill(): void;
      onData(callback: (data: string) => void): () => void;
      onExit(callback: (result: { exitCode: number; signal?: number }) => void): () => void;
    };
  }
}
