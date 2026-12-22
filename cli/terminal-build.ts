import fs from 'node:fs';
import path from 'node:path';

/**
 * Returns the source inputs that determine the Electron terminal build.
 * Packaged installations may omit source directories; in that case the
 * already-built application is authoritative.
 */
export function collectTerminalBuildSources(appRoot: string): string[] {
  const sourceRoots = [
    path.join(appRoot, 'src', 'main'),
    path.join(appRoot, 'src', 'preload'),
    path.join(appRoot, 'src', 'renderer'),
    path.join(appRoot, 'src', 'shared'),
  ];
  if (!sourceRoots.some((directory) => {
    try { return fs.statSync(directory).isDirectory(); } catch { return false; }
  })) return [];

  const files: string[] = [];
  const visit = (directory: string): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolutePath);
      else if (entry.isFile()) files.push(absolutePath);
    }
  };
  for (const directory of sourceRoots) visit(directory);

  for (const relativePath of ['electron.vite.config.ts', 'tsconfig.json', 'package.json']) {
    const absolutePath = path.join(appRoot, relativePath);
    if (fs.existsSync(absolutePath)) files.push(absolutePath);
  }
  return files;
}

/**
 * A build is stale when any required output is absent or any source input is
 * newer than the oldest required output. Checking all outputs prevents a
 * partially deleted build from being treated as launchable.
 */
export function isTerminalBuildStale(sourceFiles: string[], outputFiles: string[]): boolean {
  const existingSources = sourceFiles.filter((file) => fs.existsSync(file));
  if (existingSources.length === 0) return false;
  if (outputFiles.length === 0 || outputFiles.some((file) => !fs.existsSync(file))) return true;

  const newestSource = Math.max(...existingSources.map((file) => fs.statSync(file).mtimeMs));
  const oldestOutput = Math.min(...outputFiles.map((file) => fs.statSync(file).mtimeMs));
  return newestSource > oldestOutput;
}
