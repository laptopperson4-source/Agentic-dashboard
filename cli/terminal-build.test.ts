import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { collectTerminalBuildSources, isTerminalBuildStale } from './terminal-build.ts';

function fixture(t: TestContext): { root: string; file: (name: string, timestamp: number) => string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentic-terminal-build-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    file(name, timestamp) {
      const target = path.join(root, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, name);
      fs.utimesSync(target, timestamp / 1000, timestamp / 1000);
      return target;
    },
  };
}

test('a missing required Electron build output forces a rebuild', (t) => {
  const f = fixture(t);
  const source = f.file('src/renderer/main.ts', 10_000);
  const main = f.file('out/main/index.js', 20_000);
  const preload = f.file('out/preload/index.cjs', 20_000);
  assert.equal(isTerminalBuildStale([source], [main, preload, path.join(f.root, 'out/renderer/index.html')]), true);
});

test('a renderer source change after the last build forces a rebuild', (t) => {
  const f = fixture(t);
  const source = f.file('src/renderer/main.ts', 30_000);
  const outputs = [
    f.file('out/main/index.js', 20_000),
    f.file('out/preload/index.cjs', 20_000),
    f.file('out/renderer/index.html', 20_000),
  ];
  assert.equal(isTerminalBuildStale([source], outputs), true);
});

test('a build newer than every source input is reusable', (t) => {
  const f = fixture(t);
  const sources = [
    f.file('src/main/index.ts', 10_000),
    f.file('src/renderer/main.ts', 12_000),
    f.file('electron.vite.config.ts', 13_000),
  ];
  const outputs = [
    f.file('out/main/index.js', 20_000),
    f.file('out/preload/index.cjs', 21_000),
    f.file('out/renderer/index.html', 22_000),
  ];
  assert.equal(isTerminalBuildStale(sources, outputs), false);
});

test('packaged installations without source files keep their bundled build', (t) => {
  const f = fixture(t);
  const outputs = [
    f.file('out/main/index.js', 20_000),
    f.file('out/preload/index.cjs', 20_000),
    f.file('out/renderer/index.html', 20_000),
  ];
  assert.equal(isTerminalBuildStale([path.join(f.root, 'src/renderer/main.ts')], outputs), false);
});

test('the oldest required output determines whether the build is complete', (t) => {
  const f = fixture(t);
  const source = f.file('src/renderer/main.ts', 15_000);
  const outputs = [
    f.file('out/main/index.js', 20_000),
    f.file('out/preload/index.cjs', 20_000),
    f.file('out/renderer/index.html', 14_000),
  ];
  assert.equal(isTerminalBuildStale([source], outputs), true);
});
test('source discovery includes the renderer shared modules and Electron build config', (t) => {
  const f = fixture(t);
  const appRoot = path.join(f.root, 'app');
  for (const relative of [
    'src/main/index.ts',
    'src/preload/index.ts',
    'src/renderer/src/main.ts',
    'src/shared/terminal-chat.ts',
    'electron.vite.config.ts',
    'tsconfig.json',
    'package.json',
  ]) f.file(path.join('app', relative), 10_000);

  const sources = collectTerminalBuildSources(appRoot);
  for (const relative of [
    'src/main/index.ts',
    'src/preload/index.ts',
    'src/renderer/src/main.ts',
    'src/shared/terminal-chat.ts',
    'electron.vite.config.ts',
    'tsconfig.json',
    'package.json',
  ]) assert.ok(sources.includes(path.join(appRoot, relative)), relative + ' should be a build input');
});
