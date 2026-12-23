import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { store } from './store.ts';
import { createProjectFile, readProjectFile, writeProjectFile } from './project-executor.ts';

test('project executor enforces scoped reads, writes, and symlink safety', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-project-test-'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-project-outside-'));
  const settings = store.getState().settings;
  const originalRoot = settings.projectRootPath;
  const originalRead = settings.projectPermissions.allowFileReads;
  const originalWrite = settings.projectPermissions.allowFileWrites;

  try {
    settings.projectRootPath = root;
    settings.projectPermissions.allowFileReads = true;
    settings.projectPermissions.allowFileWrites = true;
    await fs.mkdir(path.join(root, 'src'));

    const created = await createProjectFile('src/agentic.txt', 'Agentic Systems ✓\n');
    assert.equal(created.path, 'src/agentic.txt');
    assert.equal(created.beforeHash, null);
    assert.equal(created.bytes, Buffer.byteLength('Agentic Systems ✓\n', 'utf8'));
    assert.equal((await readProjectFile('src/agentic.txt')).content, 'Agentic Systems ✓\n');
    await assert.rejects(() => createProjectFile('src/agentic.txt', 'must not replace'), /already exists/i);
    assert.equal((await readProjectFile('src/agentic.txt')).content, 'Agentic Systems ✓\n');
    await assert.rejects(() => createProjectFile('missing/new.txt', 'no parent'), /Parent directory must already exist/i);
    await assert.rejects(() => createProjectFile('../escape.txt', 'unsafe'), /relative project path|permitted project file scope/i);
    await assert.rejects(() => createProjectFile('.env', 'SECRET=value'), /permitted project file scope/i);
    await assert.rejects(() => createProjectFile('src/oversized.txt', 'x'.repeat(1_000_001)), /limited to 1 MB/i);

    const written = await writeProjectFile('src/example.ts', 'export const value = 42;');

    const agenticRoot = path.join(root, '.agentic');
    for (const child of ['artifacts', 'scratch', 'handoffs']) {
      assert.equal((await fs.stat(path.join(agenticRoot, child))).isDirectory(), true);
    }
    const ignore = await fs.readFile(path.join(root, '.gitignore'), 'utf8');
    assert.equal(ignore.split(/\r?\n/).filter((line) => line.trim().replace(/^\*\*\//, '').replace(/^\//, '').replace(/\/$/, '') === '.agentic').length, 1);
    assert.equal(written.path, 'src/example.ts');
    assert.equal(written.bytes, Buffer.byteLength('export const value = 42;', 'utf8'));
    assert.equal((await readProjectFile('src/example.ts')).content, 'export const value = 42;');

    await assert.rejects(() => readProjectFile('../outside.txt'), /relative project path|permitted project file scope/i);
    await assert.rejects(() => writeProjectFile('.env', 'SECRET=value'), /permitted project file scope/i);

    settings.projectPermissions.allowFileWrites = false;
    await assert.rejects(() => writeProjectFile('blocked.txt', 'nope'), /disabled in Settings/i);
    settings.projectPermissions.allowFileWrites = true;

    if (process.platform !== 'win32') {
      const outsideTarget = path.join(outside, 'target.txt');
      await fs.writeFile(outsideTarget, 'outside');
      await fs.symlink(outsideTarget, path.join(root, 'linked.txt'));
      await assert.rejects(() => writeProjectFile('linked.txt', 'overwrite'), /symlinks/i);

      await fs.symlink(path.join(outside, 'missing.txt'), path.join(root, 'broken-link.txt'));
      await assert.rejects(() => writeProjectFile('broken-link.txt', 'escape'), /symlinks/i);
      assert.equal(await fs.readFile(outsideTarget, 'utf8'), 'outside');

      const unsafeWorkspace = await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-project-workspace-link-'));
      await fs.symlink(outside, path.join(unsafeWorkspace, '.agentic'), 'dir');
      settings.projectRootPath = unsafeWorkspace;
      await assert.rejects(() => readProjectFile('src/example.ts'), /Agentic workspace directory must be a real directory/i);
      await fs.rm(unsafeWorkspace, { recursive: true, force: true });
    }
  } finally {
    settings.projectRootPath = originalRoot;
    settings.projectPermissions.allowFileReads = originalRead;
    settings.projectPermissions.allowFileWrites = originalWrite;
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  }
});
