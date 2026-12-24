/** Turns a logged tool call and its JSON result (often cut off mid-way) into a few readable lines. */
const NOISE = /rate limit|HTTP 429|request too large|provider .+ failed|tokens per minute/i;
export const isNoise = (text: string) => NOISE.test(text);

const VERBS: Record<string, string> = { read_file: 'Read', write_file: 'Wrote', list_files: 'Listed', run_command: 'Ran', web_search: 'Searched', open_web: 'Opened', get_task_results: 'Checked task results', send_message: 'Sent a message' };
const short = (text: string, max = 100) => (text.length > max ? text.slice(0, max - 1) + '…' : text);
const decode = (text: string) => text.replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');

export function describeStep(summary: string, content: string): { title: string; lines: string[] } {
  const [tool, ...rest] = summary.trim().replace(/^Finished: /, '').split(' ');
  const title = `${VERBS[tool] ?? tool.replace(/_/g, ' ')} ${rest.join(' ')}`.trim();
  const tasks = [...content.matchAll(/"title":"((?:[^"\\]|\\.)*)","status":"([\w-]+)"/g)];
  if (tasks.length) {
    const mark: Record<string, string> = { completed: '✓ done', failed: '✗ failed', blocked: '✗ blocked' };
    return { title, lines: tasks.slice(0, 8).map((t) => `${mark[t[2]] ?? '… ' + t[2]}  ${short(decode(t[1]), 70)}`) };
  }
  const error = /"error":"((?:[^"\\]|\\.)*)/.exec(content)?.[1];
  if (error) return { title, lines: isNoise(error) ? [] : ['✗ ' + short(decode(error))] };
  const body = /"(?:content|stdout)":"((?:[^"\\]|\\.)*)/.exec(content)?.[1];
  if (body) {
    const all = decode(body).split('\n').filter((l) => l.trim());
    return { title, lines: [...all.slice(0, 5).map((l) => short(l)), ...(all.length > 5 ? ['…'] : [])] };
  }
  const names = [...content.matchAll(/"(?:name|path)":"((?:[^"\\]|\\.)*)"/g)].map((m) => decode(m[1]));
  if (tool === 'list_files' && names.length) return { title, lines: [short(names.slice(0, 12).join(', '))] };
  const bytes = /"bytes":(\d+)/.exec(content)?.[1];
  return { title, lines: bytes ? [bytes + ' bytes'] : [] };
}
