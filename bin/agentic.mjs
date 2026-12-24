#!/usr/bin/env node
// Lets `agentic` run from any project folder; the folder it is run in becomes the task folder.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = spawnSync(process.execPath, [path.join(app, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(app, 'cli', 'agentic.ts'), ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(run.status ?? 1);
