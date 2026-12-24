import fs from 'node:fs/promises';
import path from 'node:path';

const REQUEST = /\bcreate\b[^`\n]{0,60}`([^`\n]+\.\w{1,8})`|\bfile\s+(?:called|named)\s+["'`]?([\w./-]+\.\w{1,8})|\bcreate\s+([\w/-]+\.(?:txt|md|json|csv|ya?ml))\b/i;

/** For tasks that ask for a named file, checks the disk instead of trusting the model's reply. */
export async function checkCreatedFile(task: string, root: string, startedAt: number): Promise<{ error?: string; evidence?: string }> {
  const match = /\bcreate\b/i.test(task) ? REQUEST.exec(task) : null;
  const name = match?.[1] ?? match?.[2] ?? match?.[3];
  if (!name) return {};
  const target = path.resolve(root, name);
  if (!target.startsWith(path.resolve(root) + path.sep)) return { error: `Not verified: ${name} is outside the project.` };
  const stat = await fs.stat(target).catch(() => null);
  if (!stat?.isFile()) return { error: `Not verified: ${target} does not exist.` };
  if (stat.mtimeMs < startedAt - 2000) return { error: `Not verified: ${target} existed before this task and was not created by it.` };
  const exact = /containing exactly\s+`([^`]*)`/i.exec(task)?.[1];
  if (exact !== undefined && (await fs.readFile(target, 'utf8')) !== exact) return { error: `Not verified: ${target} does not contain the exact requested text.` };
  return { evidence: `Verified on disk: ${target} (${stat.size} bytes)` };
}
