import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { store } from './store.ts';
import { writeProjectFile } from './project-executor.ts';
import { checkCreatedFile } from './file-evidence.ts';

test('F01: file creation is exclusive, contained and verified', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-f01-')));
  const settings = store.getState().settings;
  const before = { root: settings.projectRootPath, write: settings.projectPermissions.allowFileWrites };
  const started = Date.now();
  const task = 'Create `agentic.txt` containing exactly `F01 file creation test`.';
  try {
    settings.projectRootPath = root;
    settings.projectPermissions.allowFileWrites = true;
    assert.match((await checkCreatedFile(task, root, started)).error ?? '', /does not exist/);

    const made = await writeProjectFile('agentic.txt', 'F01 file creation test');
    assert.equal(made.absolutePath, path.join(root, 'agentic.txt'));
    assert.equal(await fs.readFile(made.absolutePath, 'utf8'), 'F01 file creation test');
    assert.match(made.sha256, /^[0-9a-f]{64}$/);
    assert.ok((await checkCreatedFile(task, root, started)).evidence);

    await assert.rejects(writeProjectFile('agentic.txt', 'changed'), /already exists/);
    assert.equal(await fs.readFile(made.absolutePath, 'utf8'), 'F01 file creation test');

    await fs.mkdir(path.join(root, 'sub dir'));
    for (const name of ['a.md', 'b.json', 'sub dir/my notes (v2) é.csv']) await writeProjectFile(name, name);
    for (const bad of ['../x.txt', '/etc/x.txt', 'C:\\x.txt', '.env', 'a.txt:stream', 'CON.txt', 'bad?.txt', 'trail.']) {
      await assert.rejects(writeProjectFile(bad, 'x'), /./, bad);
    }
    await assert.rejects(writeProjectFile('missing/x.txt', 'x'), /Parent directory/);
    await assert.rejects(writeProjectFile('big.txt', 'x'.repeat(1024 * 1024 + 1)), /1 MB/);

    const race = await Promise.allSettled([writeProjectFile('race.txt', 'one'), writeProjectFile('race.txt', 'two')]);
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    assert.deepEqual((await fs.readdir(root)).filter((n) => n.includes('agentic-tmp')), []);
  } finally {
    settings.projectRootPath = before.root;
    settings.projectPermissions.allowFileWrites = before.write;
    await fs.rm(root, { recursive: true, force: true });
  }
});
