import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { store } from './store.ts';
import { parseFileRequest, runFileRequest } from './file-requests.ts';

test('plain language creates, opens and edits files', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'agentic-words-')));
  const settings = store.getState().settings;
  const before = settings.projectRootPath;
  const writer = async (_i: string, current: string) => ({ text: current + '\nby model', agent: 'developer' });
  const run = (m: string, last = '') => runFileRequest(m, last, writer);
  try {
    settings.projectRootPath = root;
    await run('create a file called agentic it should be a txt file');
    assert.equal(await fs.readFile(path.join(root, 'agentic.txt'), 'utf8'), '');
    await run('add "hello" to it', 'agentic.txt');
    await run('replace "hello" with "goodbye" in agentic.txt');
    const opened = await run('open the file for me to see', 'agentic.txt');
    assert.equal(opened.handled && opened.content, 'goodbye');
    await run('update agentic.txt with a second line');
    assert.match(await fs.readFile(path.join(root, 'agentic.txt'), 'utf8'), /by model$/);
    await run('Create `f01.txt` containing exactly `F01 file creation test`.');
    assert.equal(await fs.readFile(path.join(root, 'f01.txt'), 'utf8'), 'F01 file creation test');
    await run('create a folder called Agentic testing');
    assert.ok((await fs.stat(path.join(root, 'Agentic testing'))).isDirectory());
    const go = (m: string, cwd = '') => runFileRequest(m, '', writer, cwd);
    const into = await go('go into Agentic testing');
    assert.equal(into.handled && 'cwd' in into && into.cwd, 'Agentic testing');
    await go('create a file called notes', 'Agentic testing');
    assert.ok((await fs.stat(path.join(root, 'Agentic testing', 'notes.txt'))).isFile());
    const back = await go('go back', 'Agentic testing');
    assert.equal('cwd' in back && back.cwd, '');
    const outside = await go('cd ../..');
    assert.equal('ok' in outside && outside.ok, false);
    for (const other of ['create a file upload feature', 'fix the login bug', 'show me the plan', 'add dark mode']) assert.equal(parseFileRequest(other), null, other);
  } finally {
    settings.projectRootPath = before;
    await fs.rm(root, { recursive: true, force: true });
  }
});
