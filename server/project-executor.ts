import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { store } from './store.ts';

const MAX_READ_BYTES = 1_000_000;
const MAX_WRITE_BYTES = 1_000_000;
const MAX_LIST_ENTRIES = 500;
const BLOCKED_SEGMENTS = new Set(['.git', '.ssh', '.aws', '.azure', '.kube', 'node_modules', '.next', 'dist', 'coverage']);
const activeWrites = new Set<string>();
const BLOCKED_NAMES = /^(\.env(?:\..*)?|.*\.(pem|key|p12|pfx|jks)|vault\.enc\.json|\.vault\.key|agentic-state\.json)$/i;

function assertRelativePath(input: string): string {
  const value = input.trim().replace(/\\/g, '/');
  if (!value || value.startsWith('/') || /^[a-z]:/i.test(value) || value.includes('\0')) {
    throw new Error('A relative project path is required.');
  }
  const segments = value.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..' || BLOCKED_SEGMENTS.has(part.toLowerCase()) || BLOCKED_NAMES.test(part))) {
    throw new Error('That path is outside the permitted project file scope.');
  }
  return segments.join(path.sep);
}

async function getRoot(): Promise<string> {
  const configured = store.getState().settings.projectRootPath;
  const root = await fs.realpath(path.resolve(configured));
  const stat = await fs.stat(root);
  if (!stat.isDirectory()) throw new Error('Configured project root is not a directory.');
  return root;
}

async function resolveTarget(relativePath: string, forWrite = false): Promise<string> {
  const root = await getRoot();
  const safeRelative = assertRelativePath(relativePath);
  const target = path.resolve(root, safeRelative);
  if (target === root || !target.startsWith(root + path.sep)) throw new Error('Path escaped the configured project root.');
  const parent = await fs.realpath(path.dirname(target)).catch(() => null);
  if (!parent || (parent !== root && !parent.startsWith(root + path.sep))) {
    if (!forWrite) throw new Error('Project path does not exist.');
    throw new Error('Parent directory must already exist inside the project root.');
  }
  try {
    const actual = await fs.realpath(target);
    if (actual !== root && !actual.startsWith(root + path.sep)) throw new Error('Symlink target escaped the configured project root.');
    if (forWrite && actual !== target) throw new Error('Writing through symlinks is not permitted.');
    return actual;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return target;
    throw error;
  }
}

export async function listProjectFiles(relativePath = ''): Promise<Array<{ name: string; path: string; type: 'file' | 'directory'; size: number | null }>> {
  const settings = store.getState().settings;
  if (!settings.projectPermissions.allowFileReads) throw new Error('Project file reads are disabled in Settings.');
  const root = await getRoot();
  const rel = relativePath ? assertRelativePath(relativePath) : '';
  const folder = rel ? await resolveTarget(relativePath) : root;
  const entries = await fs.readdir(folder, { withFileTypes: true });
  const output: Array<{ name: string; path: string; type: 'file' | 'directory'; size: number | null }> = [];
  for (const entry of entries.slice(0, MAX_LIST_ENTRIES)) {
    if (BLOCKED_SEGMENTS.has(entry.name.toLowerCase()) || BLOCKED_NAMES.test(entry.name) || entry.isSymbolicLink()) continue;
    const childPath = rel ? path.posix.join(rel.split(path.sep).join('/'), entry.name) : entry.name;
    if (entry.isDirectory()) output.push({ name: entry.name, path: childPath, type: 'directory', size: null });
    else if (entry.isFile()) {
      const stat = await fs.stat(path.join(folder, entry.name));
      output.push({ name: entry.name, path: childPath, type: 'file', size: stat.size });
    }
  }
  return output.sort((a, b) => Number(b.type === 'directory') - Number(a.type === 'directory') || a.name.localeCompare(b.name));
}

export async function readProjectFile(relativePath: string): Promise<{ path: string; content: string; size: number }> {
  if (!store.getState().settings.projectPermissions.allowFileReads) throw new Error('Project file reads are disabled in Settings.');
  const target = await resolveTarget(relativePath);
  const stat = await fs.stat(target);
  if (!stat.isFile() || stat.size > MAX_READ_BYTES) throw new Error('Only files up to 1 MB can be read.');
  const content = await fs.readFile(target, 'utf8');
  return { path: relativePath, content, size: stat.size };
}


export async function readProjectMedia(relativePath: string, maxBytes = 24 * 1024 * 1024): Promise<{ path: string; data: Buffer; size: number }> {
  if (!store.getState().settings.projectPermissions.allowFileReads) throw new Error('Project file reads are disabled in Settings.');
  const target = await resolveTarget(relativePath);
  const stat = await fs.stat(target);
  if (!stat.isFile() || stat.size > maxBytes) throw new Error('Media files must be regular files no larger than 24 MB.');
  const data = await fs.readFile(target);
  return { path: relativePath, data, size: stat.size };
}

export async function writeProjectFile(relativePath: string, content: string): Promise<{ path: string; bytes: number }> {
  if (!store.getState().settings.projectPermissions.allowFileWrites) throw new Error('Project file writes are disabled in Settings.');
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_WRITE_BYTES) throw new Error('File writes are limited to 1 MB per operation.');
  const target = await resolveTarget(relativePath, true);
  if (activeWrites.has(target)) throw new Error('Another agent is already writing this file. Retry after that operation finishes.');
  activeWrites.add(target);
  const temp = target + '.agentic-tmp-' + process.pid;
  try {
    await fs.writeFile(temp, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await fs.rename(temp, target);
  } finally {
    activeWrites.delete(target);
    await fs.rm(temp, { force: true }).catch(() => undefined);
  }
  return { path: relativePath, bytes };
}

const COMMANDS: Record<string, { executable: string; args: string[]; permission: 'allowCommandExecution' | 'allowDependencyInstall' | 'allowGitOperations'; timeoutMs: number }> = {
  'node-version': { executable: 'node', args: ['--version'], permission: 'allowCommandExecution', timeoutMs: 10_000 },
  'npm-version': { executable: 'npm', args: ['--version'], permission: 'allowCommandExecution', timeoutMs: 10_000 },
  'project-build': { executable: 'npm', args: ['run', 'build'], permission: 'allowCommandExecution', timeoutMs: 180_000 },
  'project-lint': { executable: 'npm', args: ['run', 'lint'], permission: 'allowCommandExecution', timeoutMs: 180_000 },
  'install-dependencies': { executable: 'npm', args: ['install', '--no-audit', '--no-fund'], permission: 'allowDependencyInstall', timeoutMs: 600_000 },
  'git-status': { executable: 'git', args: ['status', '--short'], permission: 'allowGitOperations', timeoutMs: 20_000 },
  'git-diff': { executable: 'git', args: ['diff', '--'], permission: 'allowGitOperations', timeoutMs: 20_000 },
};

export async function runProjectCommand(commandId: string): Promise<{ command: string; exitCode: number; stdout: string; stderr: string; durationMs: number }> {
  const command = COMMANDS[commandId];
  if (!command) throw new Error('Command is not in the approved command catalogue.');
  const settings = store.getState().settings;
  if (!settings.projectPermissions[command.permission]) throw new Error('Permission ' + command.permission + ' is disabled in Settings.');
  const cwd = await getRoot();
  const started = Date.now();
  return await new Promise((resolve, reject) => {
    const isWindowsNpm = process.platform === 'win32' && command.executable === 'npm';
    const executable = isWindowsNpm ? (process.env.ComSpec || 'cmd.exe') : command.executable;
    const args = isWindowsNpm ? ['/d', '/s', '/c', ['npm', ...command.args].join(' ')] : command.args;
    const child = spawn(executable, args, { cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const append = (current: string, chunk: Buffer) => (current + chunk.toString('utf8')).slice(-30_000);
    child.stdout.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk); });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error('Command timed out after ' + command.timeoutMs + ' ms.'));
      }
    }, command.timeoutMs);
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('Could not start approved command: ' + error.message));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ command: commandId, exitCode: code ?? 1, stdout, stderr, durationMs: Date.now() - started });
    });
  });
}
