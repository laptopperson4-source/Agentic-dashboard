import fs from 'node:fs/promises';
import path from 'node:path';
import { store } from './store.ts';
import { createProjectFolder, readProjectFile, writeProjectFile } from './project-executor.ts';

/** Writes file text with a model: (instruction, current text) => new text. */
export type Writer = (instruction: string, current: string) => Promise<{ text: string; agent: string }>;
type Request = { action: 'create' | 'open' | 'edit'; name: string; content?: string; instruction?: string; find?: string };

const NAME = String.raw`["'\x60]?([\w./\\-]*\w)["'\x60]?`;
const unquote = (v: string) => /^(["'`])([\s\S]*)\1\.?$/.exec(v.trim())?.[2] ?? v.trim();

/** Recognises plain-language file requests. Anything else returns null and goes to the team. */
export function parseFileRequest(message: string, last = ''): Request | null {
  const text = message.trim().replace(/^(?:(?:please|can you|could you)\s+)+/i, '');
  const pick = (v?: string) => (!v || /^(it|the file|that file|this file)$/i.test(v) ? last : v);

  const made = new RegExp(String.raw`^(?:create|make)\s+(?:me\s+)?(?:an?\s+)?(?:new\s+)?(?:(?:text|txt)\s+)?(file\s+(?:called\s+|named\s+)?)?${NAME}(.*)$`, 'is').exec(text);
  if (made) {
    let [, fileWord, name, rest] = made;
    const type = /\b(?:it\s+should\s+be|as|make\s+it)\s+(?:an?\s+)?\.?(txt|md|json|csv|html|css|js|ts|py)(?:\s+file)?\b\.?/i.exec(rest);
    if (type) rest = rest.replace(type[0], '');
    const named = /file\s+(called|named)/i.test(fileWord ?? '') || /\.\w{1,8}$/.test(name) || (fileWord && type);
    if (named) {
      if (!/\.\w{1,8}$/.test(name)) name += '.' + (type?.[1].toLowerCase() ?? 'txt');
      rest = rest.replace(/^[\s,.]+|[\s,]+$/g, '');
      const literal = /^(?:and\s+)?(?:containing(?:\s+exactly)?|with\s+(?:the\s+)?(?:text|content)|that\s+says|saying)\s*:?\s*([\s\S]+)$/i.exec(rest);
      if (literal) return { action: 'create', name, content: unquote(literal[1]) };
      return rest ? { action: 'create', name, instruction: rest } : { action: 'create', name, content: '' };
    }
  }

  const open = new RegExp(String.raw`^(?:open|show|read|display|view)\s+(?:me\s+)?(it|the file|that file|this file|(?:(?:the\s+)?file\s+(?:called\s+|named\s+)?)?${NAME})(?:\s+(?:file|for me(?: to see)?|so i can see(?: it)?))*[.!]?$`, 'i').exec(text);
  if (open) {
    const name = pick(open[2] ?? open[1]);
    if (name && (open[2] === undefined || /\.\w{1,8}$/.test(name) || /file/i.test(open[0]))) return { action: 'open', name };
  }

  const added = /^(?:add|append|write)\s+(["'`])([\s\S]+?)\1\s+(?:to|in|into)\s+(.+?)[.!]?$/i.exec(text);
  if (added && pick(added[3])) return { action: 'edit', name: pick(added[3]), content: added[2] };
  const swap = /^(?:replace|change)\s+(["'`])([\s\S]+?)\1\s+(?:with|to)\s+(["'`])([\s\S]*?)\3\s+in\s+(.+?)[.!]?$/i.exec(text);
  if (swap && pick(swap[5])) return { action: 'edit', name: pick(swap[5]), find: swap[2], content: swap[4] };
  if (/^(?:edit|change|update|add|append|write|replace|remove|fix|rewrite)\b/i.test(text)) {
    const name = /([\w./\\-]+\.(?:txt|md|json|csv|html|css|js|jsx|ts|tsx|py))\b/i.exec(text)?.[1] ?? (/\b(it|the file|that file|this file)\b/i.test(text) ? last : '');
    if (name) return { action: 'edit', name, instruction: text };
  }
  return null;
}

/** "agentic" finds agentic.txt when exactly one file in the project root has that base name. */
async function existing(name: string): Promise<string> {
  if (/\.\w{1,8}$/.test(name)) return name;
  const found = (await fs.readdir(store.getState().settings.projectRootPath)).filter((f) => path.parse(f).name.toLowerCase() === name.toLowerCase());
  if (found.length > 1) throw new Error(`Which one: ${found.join(' or ')}?`);
  return found[0] ?? name;
}

export async function runFileRequest(message: string, last: string, write: Writer) {
  const folder = /^(?:(?:please|can you|could you)\s+)*(?:create|make)\s+(?:me\s+)?(?:an?\s+)?(?:new\s+)?(?:folder|directory)\s+(?:called\s+|named\s+)?["'`]?([^"'`]+?)["'`]?[.!]?$/i.exec(message.trim())?.[1];
  if (folder) {
    try {
      return { handled: true as const, ok: true, path: undefined, note: `Coordinator created the folder ${await createProjectFolder(folder)}`, content: undefined };
    } catch (error) {
      return { handled: true as const, ok: false, path: folder, note: (error as Error).message };
    }
  }
  const request = parseFileRequest(message, last);
  if (!request) return { handled: false as const };
  try {
    if (request.action === 'create') {
      const made = request.instruction ? await write(request.instruction, '') : null;
      const result = await writeProjectFile(request.name, made?.text ?? request.content ?? '');
      return { handled: true as const, ok: true, path: result.path, note: `${made?.agent ?? 'Coordinator'} created ${result.absolutePath} (${result.bytes} bytes)`, content: made?.text ?? request.content };
    }
    const name = await existing(request.name);
    const file = await readProjectFile(name);
    if (request.action === 'open') return { handled: true as const, ok: true, path: name, note: `Opened ${name}`, content: file.content || '(the file is empty)' };
    let next: string;
    let agent = 'Coordinator';
    if (request.find !== undefined) {
      if (file.content.split(request.find).length !== 2) throw new Error(`"${request.find}" must appear exactly once in ${name}. Nothing was changed.`);
      next = file.content.replace(request.find, () => request.content!);
    } else if (request.content !== undefined) {
      next = file.content + (file.content && !file.content.endsWith('\n') ? '\n' : '') + request.content;
    } else {
      ({ text: next, agent } = await write(request.instruction!, file.content));
    }
    if ((await readProjectFile(name)).content !== file.content) throw new Error(`${name} changed while it was being edited. Nothing was saved.`);
    const result = await writeProjectFile(name, next, { overwrite: true });
    return { handled: true as const, ok: true, path: name, note: `${agent} updated ${result.absolutePath}`, content: next };
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    return { handled: true as const, ok: false, path: request.name, note: missing ? `I can't find ${request.name} in the project folder.` : (error as Error).message };
  }
}
