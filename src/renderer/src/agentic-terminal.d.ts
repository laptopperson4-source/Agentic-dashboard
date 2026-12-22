export {};

declare global {
  interface Window {
    agenticTerminal: {
      getShells(): Promise<Array<{ id: string; label: string }>>;
      start(shellId: string, cols: number, rows: number): Promise<{ shell: string; cwd: string }>;
      write(data: string): void;
      resize(cols: number, rows: number): void;
      kill(): void;
      onData(callback: (data: string) => void): () => void;
      onExit(callback: (result: { exitCode: number; signal?: number }) => void): () => void;
    };
  }
}
