import { projectRoot } from './workspace.ts';
import crypto from 'node:crypto';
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

const pendingWorkspaceInitializations = new Map<string, Promise<void>>();

export async function ensureAgenticWorkspace(rootPath: string): Promise<void> {
  const root = await fs.realpath(path.resolve(rootPath));
  const pending = pendingWorkspaceInitializations.get(root);
  if (pending) return pending;
  const initialization = (async () => {
  const ensureDirectory = async (directory: string) => {
    try {
      const stat = await fs.lstat(directory);
      if (stat.isSymbolicLink() || !stat.isDirectory()) {
        throw new Error('Agentic workspace directory must be a real directory inside the project: ' + path.relative(root, directory));
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      try { await fs.mkdir(directory); }
      catch (createError) {
        if ((createError as NodeJS.ErrnoException).code !== 'EEXIST') throw createError;
        const raced = await fs.lstat(directory);
        if (raced.isSymbolicLink() || !raced.isDirectory()) throw new Error('Agentic workspace directory must be a real directory inside the project: ' + path.relative(root, directory));
      }
    }
  };

  const agenticDirectory = path.join(root, '.agentic');
  await ensureDirectory(agenticDirectory);
  for (const child of ['artifacts', 'scratch', 'handoffs']) await ensureDirectory(path.join(agenticDirectory, child));

  const gitignorePath = path.join(root, '.gitignore');
  let current = '';
  try {
    const stat = await fs.lstat(gitignorePath);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Project .gitignore must be a regular file; refusing to follow a link.');
    current = await fs.readFile(gitignorePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const hasRule = current.split(/\r?\n/).some((line) => {
    const rule = line.trim().replace(/^\*\*\//, '').replace(/^\//, '').replace(/\/$/, '');
    return rule === '.agentic';
  });
  if (!hasRule) {
    const separator = current.length === 0 || current.endsWith('\n') ? '' : '\n';
    await fs.appendFile(gitignorePath, separator + '.agentic/\n', 'utf8');
  }
  })();
  pendingWorkspaceInitializations.set(root, initialization);
  try { await initialization; }
  finally { if (pendingWorkspaceInitializations.get(root) === initialization) pendingWorkspaceInitializations.delete(root); }
}

async function getRoot(): Promise<string> {
  const configured = projectRoot();
  const root = await fs.realpath(path.resolve(configured));
  const stat = await fs.stat(root);
  if (!stat.isDirectory()) throw new Error('Configured project root is not a directory.');
  await ensureAgenticWorkspace(root);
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
  if (forWrite) {
    try {
      const targetStat = await fs.lstat(target);
      if (targetStat.isSymbolicLink()) throw new Error('Writing through symlinks is not permitted.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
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

export async function writeProjectFile(relativePath: string, content: string): Promise<{ path: string; bytes: number; beforeHash: string | null; afterHash: string }> {
  if (!store.getState().settings.projectPermissions.allowFileWrites) throw new Error('Project file writes are disabled in Settings.');
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_WRITE_BYTES) throw new Error('File writes are limited to 1 MB per operation.');
  const target = await resolveTarget(relativePath, true);
  if (activeWrites.has(target)) throw new Error('Another agent is already writing this file. Retry after that operation finishes.');
  activeWrites.add(target);
  const hash = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
  let beforeHash: string | null = null;
  const temp = target + '.agentic-tmp-' + process.pid;
  try {
    try { beforeHash = hash(await fs.readFile(target)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    await fs.writeFile(temp, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await fs.rename(temp, target);
  } finally {
    activeWrites.delete(target);
    await fs.rm(temp, { force: true }).catch(() => undefined);
  }
  return { path: relativePath, bytes, beforeHash, afterHash: hash(content) };
}

/** Creates a new project file atomically. Existing files are never overwritten. */
export async function createProjectFile(relativePath: string, content: string): Promise<{ path: string; absolutePath: string; bytes: number; beforeHash: null; afterHash: string }> {
  if (!store.getState().settings.projectPermissions.allowFileWrites) throw new Error('Project file writes are disabled in Settings.');
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > MAX_WRITE_BYTES) throw new Error('File creation is limited to 1 MB per operation.');
  const target = await resolveTarget(relativePath, true);
  if (activeWrites.has(target)) throw new Error('Another agent is already writing this file. Retry after that operation finishes.');
  activeWrites.add(target);
  const hash = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
  try {
    let handle: Awaited<ReturnType<typeof fs.open>>;
    try { handle = await fs.open(target, 'wx', 0o600); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('A file already exists at this location. Use the file-editing operation instead of replacing it.');
      throw error;
    }
    let writeCompleted = false;
    try {
      await handle.writeFile(content, { encoding: 'utf8' });
      await handle.sync();
      writeCompleted = true;
    } finally {
      await handle.close().catch(() => undefined);
      if (!writeCompleted) await fs.rm(target, { force: true }).catch(() => undefined);
    }
    const saved = await fs.readFile(target);
    const afterHash = hash(saved);
    if (saved.byteLength !== bytes || afterHash !== hash(content)) {
      await fs.rm(target, { force: true }).catch(() => undefined);
      throw new Error('File creation verification failed: saved content does not match the requested content.');
    }
    return { path: relativePath, absolutePath: target, bytes, beforeHash: null, afterHash };
  } finally { activeWrites.delete(target); }
}


type InstallStep = { executable: string; args: string[]; label: string; timeoutMs: number };

export async function installProjectDependencies(): Promise<{ detected: string[]; steps: Array<{ label: string; exitCode: number; stdout: string; stderr: string }> }> {
  const settings = store.getState().settings;
  if (!settings.projectPermissions.allowDependencyInstall) throw new Error('Dependency installation is disabled in Settings.');
  const root = await getRoot();
  const exists = async (name: string) => fs.access(path.join(root, name)).then(() => true).catch(() => false);
  const detected: string[] = [];
  const steps: InstallStep[] = [];
  if (await exists('package.json')) {
    detected.push('Node.js');
    if (await exists('pnpm-lock.yaml')) steps.push({ executable: 'pnpm', args: ['install'], label: 'pnpm install', timeoutMs: 600_000 });
    else if (await exists('yarn.lock')) steps.push({ executable: 'yarn', args: ['install'], label: 'yarn install', timeoutMs: 600_000 });
    else if (await exists('bun.lock') || await exists('bun.lockb')) steps.push({ executable: 'bun', args: ['install'], label: 'bun install', timeoutMs: 600_000 });
    else steps.push({ executable: 'npm', args: ['install', '--no-audit', '--no-fund'], label: 'npm install', timeoutMs: 600_000 });
  }
  if (await exists('pyproject.toml') || await exists('requirements.txt')) {
    detected.push('Python');
    const python = process.platform === 'win32' ? 'py' : 'python3';
    const hasUv = await new Promise<boolean>(resolve => {
      const child = spawn('uv', ['--version'], { shell: false, windowsHide: true, stdio: 'ignore' });
      child.on('error', () => resolve(false)); child.on('close', code => resolve(code === 0));
    });
    if (hasUv && await exists('pyproject.toml')) steps.push({ executable: 'uv', args: ['sync'], label: 'uv sync', timeoutMs: 600_000 });
    else {
      steps.push({ executable: python, args: ['-m', 'venv', '.venv'], label: 'create project virtual environment', timeoutMs: 120_000 });
      const pip = process.platform === 'win32' ? path.join(root, '.venv', 'Scripts', 'python.exe') : path.join(root, '.venv', 'bin', 'python');
      if (await exists('requirements.txt')) steps.push({ executable: pip, args: ['-m', 'pip', 'install', '-r', 'requirements.txt'], label: 'install Python requirements into .venv', timeoutMs: 600_000 });
      else steps.push({ executable: pip, args: ['-m', 'pip', 'install', '-e', '.'], label: 'install Python project into .venv', timeoutMs: 600_000 });
    }
  }
  if (await exists('Cargo.toml')) { detected.push('Rust'); steps.push({ executable: 'cargo', args: ['fetch'], label: 'cargo fetch', timeoutMs: 600_000 }); }
  if (await exists('go.mod')) { detected.push('Go'); steps.push({ executable: 'go', args: ['mod', 'download'], label: 'go mod download', timeoutMs: 600_000 }); }
  if (!steps.length) throw new Error('No supported dependency manifest was found (package.json, pyproject.toml, requirements.txt, Cargo.toml or go.mod).');
  const results: Array<{ label: string; exitCode: number; stdout: string; stderr: string }> = [];
  for (const step of steps) {
    const result = await new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve, reject) => {
      const windowsNpm = process.platform === 'win32' && ['npm','pnpm','yarn','bun'].includes(step.executable);
      const executable = windowsNpm ? (process.env.ComSpec || 'cmd.exe') : step.executable;
      const args = windowsNpm ? ['/d','/s','/c',[step.executable,...step.args].join(' ')] : step.args;
      const child = spawn(executable, args, { cwd: root, shell: false, windowsHide: true, stdio: ['ignore','pipe','pipe'] });
      let stdout = ''; let stderr = '';
      child.stdout.on('data', chunk => { stdout = (stdout + String(chunk)).slice(-12000); });
      child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-12000); });
      const timer = setTimeout(() => { child.kill(); reject(new Error(step.label + ' timed out.')); }, step.timeoutMs);
      child.on('error', error => { clearTimeout(timer); reject(new Error('Could not start ' + step.label + ': ' + error.message)); });
      child.on('close', code => { clearTimeout(timer); resolve({ exitCode: code ?? 1, stdout, stderr }); });
    });
    results.push({ label: step.label, ...result });
    if (result.exitCode !== 0) break;
  }
  return { detected, steps: results };
}

const COMMANDS: Record<string, { executable: string; args: string[]; permission: 'allowCommandExecution' | 'allowDependencyInstall' | 'allowGitOperations'; timeoutMs: number }> = {
  'node-version': { executable: 'node', args: ['--version'], permission: 'allowCommandExecution', timeoutMs: 10_000 },
  'npm-version': { executable: 'npm', args: ['--version'], permission: 'allowCommandExecution', timeoutMs: 10_000 },
  'project-build': { executable: 'npm', args: ['run', 'build'], permission: 'allowCommandExecution', timeoutMs: 180_000 },
  'project-lint': { executable: 'npm', args: ['run', 'lint'], permission: 'allowCommandExecution', timeoutMs: 180_000 },
  'project-test': { executable: 'npm', args: ['test'], permission: 'allowCommandExecution', timeoutMs: 300_000 },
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

export async function createProjectFolder(relativePath: string): Promise<string> {
  if (!store.getState().settings.projectPermissions.allowFileWrites) throw new Error('Project file writes are disabled in Settings.');
  const target = await resolveTarget(relativePath, true);
  await fs.mkdir(target).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'EEXIST' ? new Error(relativePath + ' already exists.') : error;
  });
  return target;
}
