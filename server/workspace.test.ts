import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { store } from './store.ts';
import { checkFolder, inFolder } from './workspace.ts';
import { createProjectFile, readProjectFile } from './project-executor.ts';

test('tasks running at once each stay in their own folder', async () => {
  const make = async () => checkFolder(await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-task-')));
  const [one, two] = [await make(), await make()];
  const permissions = store.getState().settings.projectPermissions;
  const before = { ...permissions };
  try {
    permissions.allowFileWrites = permissions.allowFileReads = true;
    await Promise.all([one, two].map((folder) => inFolder(folder, async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await createProjectFile('same-name.txt', folder);
    })));
    for (const folder of [one, two]) assert.equal(await fs.readFile(path.join(folder, 'same-name.txt'), 'utf8'), folder);
    await assert.rejects(inFolder(one, () => readProjectFile(path.join('..', path.basename(two), 'same-name.txt'))));
    assert.throws(() => checkFolder(path.parse(one).root), /whole drive/);
  } finally {
    Object.assign(permissions, before);
    for (const folder of [one, two]) await fs.rm(folder, { recursive: true, force: true });
  }
});
