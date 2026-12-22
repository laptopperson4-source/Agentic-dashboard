import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { initializeAgenticWorkspace, listAgenticArtifacts, readAgenticArtifact } from '../src/main/artifact-workspace.js';

test('initializes hidden artifact, scratch and handoff folders and ignores the workspace', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-workspace-'));
  try {
    fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n');
    const workspace = initializeAgenticWorkspace(root);
    assert.equal(workspace.projectRoot, root);
    assert.ok(fs.statSync(workspace.artifactsDir).isDirectory());
    assert.ok(fs.statSync(workspace.scratchDir).isDirectory());
    assert.ok(fs.statSync(workspace.handoffsDir).isDirectory());
    assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /\\.agentic\\//);
    initializeAgenticWorkspace(root);
    assert.equal((fs.readFileSync(path.join(root, '.gitignore'), 'utf8').match(/\\.agentic\\//g) ?? []).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('lists and reads regular artifacts while rejecting traversal and symlinks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-artifacts-'));
  try {
    const workspace = initializeAgenticWorkspace(root);
    fs.mkdirSync(path.join(workspace.artifactsDir, 'reports'));
    fs.writeFileSync(path.join(workspace.artifactsDir, 'reports', 'summary.md'), '# Summary\n');
    const artifacts = listAgenticArtifacts(root);
    assert.equal(artifacts.length, 1);
    assert.equal(artifacts[0].relativePath, 'reports/summary.md');
    assert.equal(readAgenticArtifact(root, 'reports/summary.md'), '# Summary\n');
    assert.throws(() => readAgenticArtifact(root, '../scratch/private.txt'), /outside the artifacts directory/);
    const link = path.join(workspace.artifactsDir, 'external');
    try {
      fs.symlinkSync(path.join(root, '.gitignore'), link);
      assert.equal(listAgenticArtifacts(root).length, 1);
      assert.throws(() => readAgenticArtifact(root, 'external'), /Symbolic links/);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
