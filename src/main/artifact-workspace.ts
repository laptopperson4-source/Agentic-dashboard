import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export type AgenticArtifact = {
  name: string;
  relativePath: string;
  size: number;
  modifiedAt: string;
};

export type AgenticWorkspace = {
  projectRoot: string;
  agenticRoot: string;
  artifactsDir: string;
  scratchDir: string;
  handoffsDir: string;
};

function projectRootFor(workspacePath: string): string {
  const resolved = path.resolve(workspacePath);
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: resolved,
    encoding: 'utf8',
    windowsHide: true,
  });
  const root = result.status === 0 ? result.stdout.trim() : '';
  return root && fs.existsSync(root) && fs.statSync(root).isDirectory() ? path.resolve(root) : resolved;
}

function ensureDirectory(directory: string): void {
  if (fs.existsSync(directory)) {
    const stat = fs.lstatSync(directory);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error('Refusing to initialize Agentic workspace through a non-directory path: ' + directory);
    }
    return;
  }
  fs.mkdirSync(directory, { recursive: true });
}

function ensureGitIgnored(projectRoot: string): void {
  const ignorePath = path.join(projectRoot, '.gitignore');
  const existing = fs.existsSync(ignorePath) ? fs.readFileSync(ignorePath, 'utf8') : '';
  if (/^\.agentic\/?\s*$/m.test(existing)) return;
  const prefix = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
  fs.writeFileSync(ignorePath, prefix + '.agentic/\n', 'utf8');
}

export function initializeAgenticWorkspace(workspacePath: string): AgenticWorkspace {
  if (!workspacePath || !fs.existsSync(workspacePath) || !fs.statSync(workspacePath).isDirectory()) {
    throw new Error('Agentic workspace directory does not exist.');
  }
  const projectRoot = projectRootFor(workspacePath);
  const agenticRoot = path.join(projectRoot, '.agentic');
  ensureDirectory(agenticRoot);
  const artifactsDir = path.join(agenticRoot, 'artifacts');
  const scratchDir = path.join(agenticRoot, 'scratch');
  const handoffsDir = path.join(agenticRoot, 'handoffs');
  ensureDirectory(artifactsDir);
  ensureDirectory(scratchDir);
  ensureDirectory(handoffsDir);
  ensureGitIgnored(projectRoot);
  return { projectRoot, agenticRoot, artifactsDir, scratchDir, handoffsDir };
}

export function listAgenticArtifacts(projectRoot: string): AgenticArtifact[] {
  const root = path.resolve(projectRoot);
  const artifactsDir = path.join(root, '.agentic', 'artifacts');
  if (!fs.existsSync(artifactsDir)) return [];
  if (fs.lstatSync(artifactsDir).isSymbolicLink() || !fs.statSync(artifactsDir).isDirectory()) return [];
  const results: AgenticArtifact[] = [];
  const visit = (directory: string): void => {
    if (results.length >= 500) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        const stat = fs.statSync(absolute);
        const relativePath = path.relative(artifactsDir, absolute).split(path.sep).join('/');
        results.push({
          name: entry.name,
          relativePath,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
        if (results.length >= 500) return;
      }
    }
  };
  visit(artifactsDir);
  return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

export function readAgenticArtifact(projectRoot: string, relativePath: string): string {
  if (typeof relativePath !== 'string' || !relativePath.trim() || path.isAbsolute(relativePath)) {
    throw new Error('Invalid artifact path.');
  }
  const root = path.resolve(projectRoot);
  const artifactsDir = path.resolve(root, '.agentic', 'artifacts');
  if (fs.existsSync(artifactsDir) && fs.lstatSync(artifactsDir).isSymbolicLink()) throw new Error('Symbolic links are not allowed in artifact previews.');
  const target = path.resolve(artifactsDir, relativePath);
  const relative = path.relative(artifactsDir, target);
  if (!relative || relative.startsWith('..' + path.sep) || relative === '..') throw new Error('Artifact path is outside the artifacts directory.');
  let cursor = artifactsDir;
  for (const segment of relative.split(path.sep)) {
    cursor = path.join(cursor, segment);
    if (fs.existsSync(cursor) && fs.lstatSync(cursor).isSymbolicLink()) throw new Error('Symbolic links are not allowed in artifact previews.');
  }
  const stat = fs.statSync(target);
  if (!stat.isFile()) throw new Error('Artifact is not a regular file.');
  if (stat.size > 1024 * 1024) throw new Error('Artifact preview is limited to 1 MB.');
  return fs.readFileSync(target, 'utf8');
}
