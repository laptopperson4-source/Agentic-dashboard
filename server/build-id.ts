import fs from 'node:fs';
import path from 'node:path';

/** Changes whenever server code changes, so a launcher can tell that a running server is out of date. */
export function buildId(root: string): string {
  let newest = fs.statSync(path.join(root, 'server.ts')).mtimeMs;
  for (const folder of ['server', path.join('src', 'shared')]) {
    for (const name of fs.readdirSync(path.join(root, folder))) newest = Math.max(newest, fs.statSync(path.join(root, folder, name)).mtimeMs);
  }
  return String(Math.floor(newest));
}
