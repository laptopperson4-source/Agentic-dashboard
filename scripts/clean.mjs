#!/usr/bin/env node
/**
 * Cross-platform clean for Agentic Systems build artifacts.
 * Replaces `rm -rf` so `npm run clean` works on Windows, macOS, and Linux.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const targets = [
  'dist',
  'out',
  'server.js',
  'server.js.map',
];

function rmRecursive(targetPath) {
  if (!fs.existsSync(targetPath)) return false;
  fs.rmSync(targetPath, { recursive: true, force: true });
  return true;
}

let removed = 0;
for (const rel of targets) {
  const full = path.join(root, rel);
  if (rmRecursive(full)) {
    console.log(`[clean] removed ${rel}`);
    removed += 1;
  }
}

if (removed === 0) {
  console.log('[clean] nothing to remove');
}
