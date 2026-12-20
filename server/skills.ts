import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { store } from './store.ts';

export type AgentSkill = { name: string; description: string; directory: string; source: 'project' | 'claude-user' | 'agent-user' };

const MAX_SKILL_FILE = 256_000;
const SKILL_DIRS = [
  { path: (root: string) => path.join(root, '.agentic', 'skills'), source: 'project' as const },
  { path: (root: string) => path.join(root, '.claude', 'skills'), source: 'project' as const },
  { path: () => path.join(os.homedir(), '.claude', 'skills'), source: 'claude-user' as const },
  { path: () => path.join(os.homedir(), '.agents', 'skills'), source: 'agent-user' as const },
];

async function projectRoot(): Promise<string> {
  if (!store.getState().settings.projectPermissions.allowFileReads) throw new Error('Project file reads are disabled in Settings.');
  return fs.realpath(path.resolve(store.getState().settings.projectRootPath));
}

function parseSkillFrontmatter(raw: string): { name: string; description: string } {
  const match = raw.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) throw new Error('SKILL.md must start with YAML frontmatter.');
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const item = line.match(/^([a-zA-Z][\w-]*):\s*(.*?)\s*$/);
    if (item) fields[item[1]] = item[2].replace(/^['"]|['"]$/g, '');
  }
  const name = fields.name ?? '';
  const description = fields.description ?? '';
  if (!/^[a-z0-9-]{1,64}$/.test(name) || !description || description.length > 1024) {
    throw new Error('Skill metadata is invalid: name must be lowercase letters, numbers or hyphens (max 64); description is required (max 1024).');
  }
  return { name, description };
}

async function safeSkillDirectories(base: string): Promise<string[]> {
  const root = await fs.realpath(base).catch(() => null);
  if (!root) return [];
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
    const dir = path.join(root, entry.name);
    const stat = await fs.lstat(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
    try {
      const file = await fs.realpath(path.join(dir, 'SKILL.md'));
      if (file.startsWith(root + path.sep)) found.push(dir);
    } catch { /* Not a skill directory. */ }
  }
  return found;
}

export async function listAgentSkills(): Promise<AgentSkill[]> {
  const root = await projectRoot();
  const results: AgentSkill[] = [];
  for (const entry of SKILL_DIRS) {
    const base = entry.path(root);
    for (const directory of await safeSkillDirectories(base)) {
      try {
        const file = await fs.readFile(path.join(directory, 'SKILL.md'), 'utf8');
        if (Buffer.byteLength(file, 'utf8') > MAX_SKILL_FILE) continue;
        const meta = parseSkillFrontmatter(file);
        results.push({ ...meta, directory, source: entry.source });
      } catch { /* Ignore malformed or oversized skills; report valid skills only. */ }
    }
  }
  return results;
}

export async function readAgentSkill(name: string): Promise<{ skill: AgentSkill; instructions: string; files: string[] }> {
  const skills = await listAgentSkills();
  const skill = skills.find(item => item.name === name);
  if (!skill) throw new Error('Skill not found or its metadata is invalid.');
  const skillFile = await fs.readFile(path.join(skill.directory, 'SKILL.md'), 'utf8');
  const files: string[] = [];
  async function walk(folder: string, prefix = ''): Promise<void> {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || entry.name === 'node_modules' || entry.name === '.git') continue;
      const relative = path.posix.join(prefix, entry.name);
      const absolute = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(absolute, relative);
      else if (entry.isFile()) files.push(relative);
    }
  }
  await walk(skill.directory);
  return { skill, instructions: skillFile, files: files.slice(0, 300) };
}

/** Import a skill repository from GitHub. Scripts are copied as data and never executed during installation. */
export async function installSkillFromGitHub(repositoryUrl: string, skillPath = ''): Promise<{ installed: string[]; destination: string }> {
  const settings = store.getState().settings;
  if (!settings.projectPermissions.allowDependencyInstall) throw new Error('Skill installation is disabled: enable dependency installation in Settings.');
  const match = repositoryUrl.match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
  if (!match) throw new Error('Only public GitHub repository URLs are currently supported for skill imports.');
  const root = await projectRoot();
  const destination = path.join(root, '.agentic', 'skills');
  await fs.mkdir(destination, { recursive: true });
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-skill-'));
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('git', ['clone', '--depth', '1', '--filter=blob:none', repositoryUrl, path.join(temp, 'repo')], { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-3000); });
      const timer = setTimeout(() => { child.kill(); reject(new Error('Skill repository download timed out.')); }, 120_000);
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('Git clone failed: ' + stderr)); });
    });
    const repo = path.join(temp, 'repo');
    const searchRoot = skillPath ? path.resolve(repo, skillPath) : repo;
    if (!searchRoot.startsWith(repo + path.sep) && searchRoot !== repo) throw new Error('Invalid skill path.');
    const candidates: string[] = [];
    async function find(folder: string, depth: number): Promise<void> {
      if (depth > 5 || candidates.length >= 100) return;
      const entries = await fs.readdir(folder, { withFileTypes: true });
      if (entries.some(e => e.isFile() && e.name === 'SKILL.md')) { candidates.push(folder); return; }
      for (const entry of entries) if (entry.isDirectory() && !entry.isSymbolicLink() && !['.git','node_modules'].includes(entry.name)) await find(path.join(folder, entry.name), depth + 1);
    }
    await find(searchRoot, 0);
    if (!candidates.length) throw new Error('No SKILL.md was found in the selected GitHub repository path.');
    const installed: string[] = [];
    for (const source of candidates) {
      const raw = await fs.readFile(path.join(source, 'SKILL.md'), 'utf8');
      if (Buffer.byteLength(raw, 'utf8') > MAX_SKILL_FILE) continue;
      const meta = parseSkillFrontmatter(raw);
      const target = path.join(destination, meta.name);
      await fs.rm(target, { recursive: true, force: true });
      await fs.cp(source, target, { recursive: true, filter: (src) => !src.split(path.sep).some(part => part === '.git' || part === 'node_modules') });
      installed.push(meta.name);
    }
    if (!installed.length) throw new Error('No valid skills were found to install.');
    return { installed, destination: '.agentic/skills' };
  } finally {
    await fs.rm(temp, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function readAgentSkillResource(name: string, relativePath: string): Promise<{ path: string; content: string }> {
  const skill = (await listAgentSkills()).find(item => item.name === name);
  if (!skill) throw new Error('Skill not found.');
  const normalized = relativePath.replace(/\\\\/g, '/');
  if (!normalized || normalized.startsWith('/') || normalized.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Invalid skill resource path.');
  const root = await fs.realpath(skill.directory);
  const target = await fs.realpath(path.resolve(root, normalized));
  if (!target.startsWith(root + path.sep)) throw new Error('Skill resource escaped its skill directory.');
  const stat = await fs.stat(target);
  if (!stat.isFile() || stat.size > MAX_SKILL_FILE) throw new Error('Skill resources must be regular files up to 256 KB.');
  return { path: normalized, content: await fs.readFile(target, 'utf8') };
}

export async function runAgentSkillScript(name: string, relativePath: string, args: string[] = []): Promise<{ script: string; exitCode: number; stdout: string; stderr: string; durationMs: number }> {
  if (!store.getState().settings.projectPermissions.allowCommandExecution) throw new Error('Skill script execution is disabled in Settings.');
  if (args.length > 30 || args.some(arg => typeof arg !== 'string' || arg.length > 1000)) throw new Error('Skill script arguments exceed the allowed limits.');
  const skill = (await listAgentSkills()).find(item => item.name === name);
  if (!skill) throw new Error('Skill not found.');
  const normalized = relativePath.replace(/\\/g, '/');
  if (!normalized.startsWith('scripts/') || normalized.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Only files inside a skill scripts/ directory can be executed.');
  const root = await fs.realpath(skill.directory);
  const script = await fs.realpath(path.resolve(root, normalized));
  if (!script.startsWith(root + path.sep)) throw new Error('Skill script escaped its skill directory.');
  const stat = await fs.stat(script);
  if (!stat.isFile() || stat.size > 2_000_000) throw new Error('Skill script must be a regular file up to 2 MB.');
  const ext = path.extname(script).toLowerCase();
  const interpreters: Record<string, { command: string; prefix: string[] }> = {
    '.py': { command: process.platform === 'win32' ? 'python' : 'python3', prefix: [script] },
    '.js': { command: 'node', prefix: [script] },
    '.mjs': { command: 'node', prefix: [script] },
    '.cjs': { command: 'node', prefix: [script] },
    '.ps1': { command: 'powershell.exe', prefix: ['-NoProfile', '-NonInteractive', '-File', script] },
    '.sh': { command: 'bash', prefix: [script] },
  };
  const interpreter = interpreters[ext];
  if (!interpreter) throw new Error('Unsupported skill script type. Supported: .py, .js, .mjs, .cjs, .ps1 and .sh.');
  const started = Date.now();
  return await new Promise((resolve, reject) => {
    const safeEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP, LANG: process.env.LANG };
    const child = spawn(interpreter.command, [...interpreter.prefix, ...args], { cwd: skill.directory, shell: false, windowsHide: true, env: safeEnv, stdio: ['ignore','pipe','pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', chunk => { stdout = (stdout + String(chunk)).slice(-20000); });
    child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-20000); });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Skill script timed out after 120 seconds.')); }, 120_000);
    child.on('error', error => { clearTimeout(timer); reject(new Error('Could not start skill script: ' + error.message)); });
    child.on('close', code => { clearTimeout(timer); resolve({ script: normalized, exitCode: code ?? 1, stdout, stderr, durationMs: Date.now() - started }); });
  });
}
