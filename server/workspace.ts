import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { store } from './store.ts';

const active = new AsyncLocalStorage<string>();

/** The folder the current task works in; the dashboard setting is only the fallback. */
export const projectRoot = (): string => active.getStore() ?? store.getState().settings.projectRootPath;
export const inFolder = <T>(folder: string | undefined, work: () => T): T => active.run(folder || projectRoot(), work);

export function checkFolder(input: string): string {
  const folder = fs.realpathSync(path.resolve(input));
  if (!fs.statSync(folder).isDirectory()) throw new Error('That path is not a folder.');
  if (folder === path.parse(folder).root) throw new Error('A whole drive cannot be used as a task folder.');
  return folder;
}
