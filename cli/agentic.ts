#!/usr/bin/env tsx
/**
 * Agentic Systems CLI (`agentic`)
 * Full terminal parity with the local Agentic dashboard.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { launchDesktopTerminal } from './terminal-launcher.ts';
import { shouldLaunchDesktopTerminal } from './command-routing.ts';
import {
  ALL_AGENT_LOG_KINDS,
  ALL_AGENT_ROLES,
  ALL_AGENT_STATUSES,
  PROVIDER_CATALOG,
  type AgentLogEntry,
  type AgentLogKind,
  type AgentRole,
  type AgentStatus,
  type DashboardSnapshot,
  type ModelCapability,
  type ProviderKind,
  type TaskStatus,
} from '../src/shared/types.ts';
import {
  computeOverviewMetrics,
  filterActivityEvents,
  filterAgentLogs,
  formatTokens,
  formatUsd,
} from '../src/shared/logic.ts';

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean | string[]>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const eqIndex = token.indexOf('=');
    let key: string;
    let value: string | boolean;
    if (eqIndex !== -1) {
      key = token.slice(2, eqIndex);
      value = token.slice(eqIndex + 1);
    } else {
      key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        value = next;
        i += 1;
      } else {
        value = true;
      }
    }
    const existing = flags[key];
    if (existing === undefined) {
      flags[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(String(value));
    } else {
      flags[key] = [String(existing), String(value)];
    }
  }

  return { positionals, flags };
}

function flagString(flags: ParsedArgs['flags'], key: string): string | undefined {
  const v = flags[key];
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v[v.length - 1];
  return undefined;
}

function flagList(flags: ParsedArgs['flags'], key: string): string[] {
  const v = flags[key];
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v;
  return [];
}

function flagBool(flags: ParsedArgs['flags'], key: string): boolean {
  return flags[key] === true || flags[key] === 'true';
}

function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatTs(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Server URL must use http:// or https://');
  }
  return trimmed;
}

async function readStdinAll(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function promptSecret(promptText: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new Error('No TTY available for secret prompt. Use --key-stdin or --key-env <VAR>.');
  }
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stderr,
      terminal: true,
    });
    const internalRl = rl as unknown as {
      _writeToOutput: (str: string) => void;
      stdoutMuted?: boolean;
    };
    process.stderr.write(promptText);
    internalRl.stdoutMuted = true;
    internalRl._writeToOutput = (str: string) => {
      if (internalRl.stdoutMuted && str !== '\n' && str !== '\r\n') {
        process.stderr.write('*');
      } else {
        process.stderr.write(str);
      }
    };
    rl.question('', (answer) => {
      internalRl.stdoutMuted = false;
      rl.close();
      process.stderr.write('\n');
      resolve(answer.trim());
    });
    rl.on('SIGINT', () => {
      rl.close();
      process.stderr.write('\n');
      reject(new Error('Cancelled.'));
    });
  });
}

async function resolveApiKey(flags: ParsedArgs['flags']): Promise<string> {
  if (flagBool(flags, 'key-stdin')) {
    const key = await readStdinAll();
    if (!key) throw new Error('Standard input was empty; expected an API key.');
    return key;
  }
  const envName = flagString(flags, 'key-env');
  if (envName) {
    const key = process.env[envName]?.trim();
    if (!key) throw new Error(`Environment variable "${envName}" is empty or unset.`);
    return key;
  }
  const direct = flagString(flags, 'key');
  if (direct) {
    process.stderr.write(
      'Note: prefer --key-env <VAR>, --key-stdin, or the interactive prompt to keep secrets out of shell history.\n',
    );
    return direct.trim();
  }
  const entered = await promptSecret('API key (hidden): ');
  if (!entered) throw new Error('API key is required.');
  return entered;
}

function setNestedValue(target: Record<string, unknown>, dottedPath: string, rawValue: unknown): void {
  const parts = dottedPath.split('.').filter(Boolean);
  if (parts.length === 0) throw new Error('Setting key is required.');
  for (const part of parts) {
    if (part === '__proto__' || part === 'constructor' || part === 'prototype') {
      throw new Error(`Invalid setting key segment: ${part}`);
    }
  }
  let cursor = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    if (!cursor[key] || typeof cursor[key] !== 'object' || Array.isArray(cursor[key])) {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]] = rawValue;
}

function parseScalar(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null' || raw === 'none') return null;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

function printAgentLogEntry(entry: AgentLogEntry): void {
  const meta = entry.metadata ? ` ${JSON.stringify(entry.metadata)}` : '';
  const taskTag = entry.taskId ? ` [${entry.taskId}]` : '';
  process.stdout.write(
    `[${formatTs(entry.timestamp)}] [${entry.agentId}] [${entry.kind}]${taskTag} ${entry.summary}${meta}\n`,
  );
  if (entry.content) {
    const indented = entry.content
      .split('\n')
      .map((line) => `  ${line}`)
      .join('\n');
    process.stdout.write(`${indented}\n`);
  }
}

function printUsage(): void {
  process.stdout.write(`Agentic Systems CLI (agentic)
Usage: agentic [--url <url>] [--json] <command> [options]

Environment:
  AGENTIC_URL         Runtime base URL (default: http://127.0.0.1:7331)
  AGENTIC_API_TOKEN   Bearer token for a remote server that requires API authentication

Commands:
  status                               Show overview metrics and runtime health
  health                               Check backend health
  runtime info                         Show runtime state and execution settings
  runtime health                       Check backend health and runtime availability
  runtime restart                     Restart the server process when no agent is executing
  runtime reset                       Clear runtime activity, agent logs and terminal messages
  web search <query>                  Search the public web
  web open <https-url>                Open a public HTML/text page
  web download <https-url>            Download a public resource
  backup --output <file>              Create a backup without vault secrets
  restore <backup-file> [--apply]     Preview restore; --apply commits it
  project list                         Show the currently selected workspace
  project open <project-path>           Set the active project workspace
  project switch <project-path>         Switch the active workspace (alias for open)
  project info                         Show the configured project workspace
  project scan                          Inspect root files and common project manifests
  project init [--template default]     Create .agentic/AGENTIC.md without overwriting an existing file
  project files list [path]            List files in the configured project workspace
  project files read <path>            Read a permitted project file
  project files write <path> --content <text>
                                       Create or update a permitted project file
  project command <command-id>         Run an approved project command (build, lint, test, git status, etc.)
  build                                Run the configured project build script
  lint                                 Run the configured project lint script
  test                                 Run the configured project test script
  files search "<query>" [--path <dir>] [--glob <pattern>]
                                       Search permitted project files
  files diff                           Show the current Git diff (requires Git permission)
  doctor [--deep]                      Check runtime, models, permissions and project tooling
  diagnostics [--output <file>] [--redact]
                                       Write a redacted diagnostic report
  export <logs|usage|activity|report> --output <file> [--format <json|csv|markdown>]
                                       Export selected operational data
  media inspect <file-path> [--prompt <question>] [--model <model-id>]
  media image <image-path> "<question>" [--model <model-id>]
  media video <video-path> "<question>" [--model <model-id>]
  media audio <audio-path> "<instruction>" [--model <model-id>]
                                       Inspect project image, video, or audio with a compatible model
  chat                                 Start a persistent interactive chat session
  chat resume <session-id>              Resume a saved local chat session
  ask "<question>" [--model <model-id>]  Ask a configured model a single-turn question
  review [--path <file-path>] [--model <model-id>]
                                       Review a project file or current Git diff
  debug "<problem>" [--path <file-path>] [--model <model-id>]
                                       Analyze a problem with optional project-file context
  resource list                         List files in .agentic/resources
  skills list [--source <source>]       List installed Agent Skills
  skills search "<query>"               Search installed skills by name or description
  skills read <skill-name>              Read skill instructions and file inventory
  skills resource <skill-name> <path>   Read a skill reference/resource file
  skills install <github-url> [--path <subdirectory>]
                                       Install from an allowlisted GitHub repository
  skills dependencies <skill-name> --install
                                       Install the skill's declared dependencies
  skills run <skill-name> <script-path> [--arg <value> ...]
                                       Execute a permitted skill script
  run "<instruction>" [--model <id>] [--task "<title>" ...] [--background] [--timeout <seconds>]
                                       Create and optionally follow an autonomous objective
  work list [--status <status>]        List objectives and their tasks
  work resume <objective-or-task-id>   Requeue blocked or failed tasks
  work cancel <objective-or-task-id>   Remove queued/blocked tasks (active interruption unsupported)
  work follow <objective-or-task-id>   Follow task progress until it stops

  setup complete [--max-agents N] [--max-per-model N] [--auto-spawn bool]
                 [--auto-role-switch bool] [--persistent-recovery bool] [--idle-retirement bool]
  setup reset                          Re-open first-time setup wizard

  cred list                            List stored credentials (masked only)
  cred add --provider <kind> --name <name> [--base-url <url>] [--priority N]
           [--no-verify] [--disabled] [--key-env VAR | --key-stdin | --key KEY]
  cred update <id> [--name <n>] [--priority N] [--base-url <url>] [--key-env VAR | --key-stdin]
  cred verify <id>                     Verify connection and discover models
  cred enable <id> | cred disable <id> | cred delete <id>

  model list                           List registered models
  model discover                       Verify enabled credentials and discover models
  model add --credential <id> --provider <kind> --model <modelId> [--name <n>]
            [--caps a,b] [--roles a,b] [--context N] [--priority N] [--fallback <id>] [--disabled]
  model update <id> [--name <n>] [--priority N] [--caps a,b] [--roles a,b] [--context N] [--fallback <id|none>]
  model enable <id> | model disable <id> | model delete <id>

  spawn --name <name> --role <role> [--model <id>] [--status <st>] [--action <text>]
  agent list                           List all agents
  agent spawn ...                      Alias for spawn
  agent update <id> [--name <n>] [--role <r>] [--model <id|none>] [--status <s>] [--action <text>]
  agent pause <id> | agent resume <id> | agent retire <id> | agent delete <id>

  log [agentId] [--kind <k>] [--task <id>] [--search <q>] [--limit N] [--asc] [--follow]
  log add <agentId> --kind <k> --summary <text> [--content <text>] [--task <id>]
  log clear [agentId]                  Clear agent logs (one agent or all)

  objective "<title>" [--desc <text>] [--model <id>] [--task <text> ...]
  task list [--status <s>]
  task add --title <t> [--desc <d>] [--objective <id>] [--role <r>] [--agent <id>] [--dep <id> ...] [--status <s>]
  task update <id> [--title <t>] [--desc <d>] [--status <s>] [--agent <id|none>] [--role <r|none>] [--error <e>]
  task status <id> <status>
  task assign <id> <agentId|none>
  task pause <id> | task resume <id>
  tasks pause-all | tasks resume-all | tasks delete-all
  task delete <id>
  clear                                Clear the terminal screen only

  usage [--by provider|credential|model|agent|task]
  pricing list
  pricing set --provider <kind> --model <modelId> --input <usd> --output <usd> [--cached <usd>] --source <note>
  limits set [--daily-usd <n|none>] [--monthly-usd <n|none>] [--daily-tokens <n|none>] [--alert-pct N]

  activity [--type <t>] [--provider <p>] [--agent <id>] [--model <m>] [--task <id>] [--search <q>] [--limit N]
  activity clear

  safety get                           Show agent approval mode and capability permissions
  safety mode <always|destructive-only|autonomous>
  safety set <file-reads|file-writes|commands|deps|git|destructive> <true|false>

  approvals list [--pending]           List agent approval requests
  approvals approve <id>               Approve a pending agent action
  approvals deny <id>                  Deny a pending agent action

  settings get
  settings set <dot.path> <value> | settings set --json '<object>'
`);
}

async function main(): Promise<void> {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const jsonMode = flagBool(flags, 'json');
  const defaultPort = process.env.PORT || '7331';
  const baseUrl = normalizeBaseUrl(
    flagString(flags, 'url') || process.env.AGENTIC_URL || `http://127.0.0.1:${defaultPort}`,
  );

  const cmd = positionals[0];
  const sub = positionals[1];

  if (cmd === 'help' || flagBool(flags, 'help') || flagBool(flags, 'h')) {
    printUsage();
    return;
  }
  const terminalSession = process.env.AGENTIC_TERMINAL_SESSION === '1';
  if (shouldLaunchDesktopTerminal(cmd, terminalSession)) {
    if (cmd) process.stdout.write('Agentic commands run inside Agentic Terminal. Opened the terminal; re-enter your command there. Use "agentic doctor" for system troubleshooting.\n');
    await launchDesktopTerminal();
    return;
  }
  if (!cmd) {
    printUsage();
    return;
  }

  async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.AGENTIC_API_TOKEN ? { Authorization: `Bearer ${process.env.AGENTIC_API_TOKEN}` } : {}),
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    let payload: unknown = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }
    if (!res.ok) {
      if (res.status === 422 && payload && typeof payload === 'object' && 'exitCode' in payload) {
        return payload as T;
      }
      const msg =
        payload && typeof payload === 'object' && 'error' in payload && typeof (payload as { error: unknown }).error === 'string'
          ? (payload as { error: string }).error
          : `HTTP ${res.status}`;
      throw new Error(msg);
    }
    return payload as T;
  }

  async function selectDecompositionModel(requested?: string): Promise<string | null> {
    if (requested) return requested;
    const snapshot = await apiRequest<DashboardSnapshot>('/api/state');
    const candidates = snapshot.models
      .filter((model) => model.enabled && snapshot.credentials.some((credential) => credential.id === model.credentialId && credential.enabled))
      .sort((a, b) => a.priority - b.priority || a.displayName.localeCompare(b.displayName));
    return candidates[0]?.id ?? null;
  }

  const out = (data: unknown, humanFn: () => void) => {
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    } else {
      humanFn();
    }
  };

  // Runtime and project workspace
  if (cmd === 'runtime') {
    if (sub === 'info') {
      const runtime = await apiRequest<{ running: boolean; queuedTasks: number; activeTasks: number; activeAgents: number; settings: DashboardSnapshot['settings']['runtime'] }>('/api/runtime');
      out(runtime, () => {
        process.stdout.write('Runtime: ' + (runtime.running ? 'running' : 'stopped') + '\n');
        process.stdout.write('Queued / active tasks: ' + runtime.queuedTasks + ' / ' + runtime.activeTasks + '\n');
        process.stdout.write('Active agents: ' + runtime.activeAgents + '\n');
        process.stdout.write('Concurrent agent limit: ' + runtime.settings.maxConcurrentAgents + '\n');
        process.stdout.write('Persistent recovery: ' + (runtime.settings.persistentRecovery ? 'enabled' : 'disabled') + '\n');
      });
      return;
    }
    if (sub === 'health') {
      const health = await apiRequest<{ ok: boolean; serverTime: string; runtime: string }>('/api/health');
      out(health, () => process.stdout.write('Runtime health: ' + (health.ok ? 'ok' : 'unavailable') + ' (' + health.serverTime + ')\n'));
      return;
    }
    if (sub === 'restart') {
      await apiRequest<{ restarting: boolean }>('/api/runtime/restart', { method: 'POST' });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const startedAt = Date.now();
      let healthy = false;
      while (Date.now() - startedAt < 30_000) {
        try { await apiRequest('/api/health'); healthy = true; break; }
        catch { await new Promise((resolve) => setTimeout(resolve, 500)); }
      }
      if (!healthy) throw new Error('The server did not become healthy within 30 seconds after restart.');
      out({ restarted: true, healthy: true }, () => process.stdout.write('Agentic server restarted and health check passed.\n'));
      return;
    }
    throw new Error('Usage: agentic runtime <info|health|restart>');
  }

  if (cmd === 'web') {
    if (sub === 'search') {
      const query = positionals.slice(2).join(' ').trim();
      if (!query) throw new Error('Usage: agentic web search <query> [--limit N]');
      const result = await apiRequest<{ query: string; provider: string; results: Array<{ title: string; url: string; snippet: string }> }>('/api/web/search', { method: 'POST', body: JSON.stringify({ query, limit: Number(flagString(flags, 'limit') ?? 8) }) });
      out(result, () => {
        process.stdout.write('Search: ' + result.query + ' (' + result.provider + ')\n');
        if (result.results.length === 0) {
          process.stdout.write('No results found.\n');
          return;
        }
        for (const item of result.results) process.stdout.write('\n' + item.title + '\n' + item.url + '\n' + item.snippet + '\n');
      });
      return;
    }
    if (sub === 'open') {
      const url = positionals[2];
      if (!url) throw new Error('Usage: agentic web open <https-url>');
      const result = await apiRequest<{ url: string; title: string; content: string; truncated: boolean }>('/api/web/open', { method: 'POST', body: JSON.stringify({ url }) });
      out(result, () => process.stdout.write(result.title + '\n' + result.url + '\n\n' + result.content + (result.truncated ? '\n[Content truncated]' : '') + '\n'));
      return;
    }
    if (sub === 'download') {
      const url = positionals[2];
      if (!url) throw new Error('Usage: agentic web download <https-url>');
      const result = await apiRequest<{ url: string; path: string; bytes: number; contentType: string }>('/api/web/download', { method: 'POST', body: JSON.stringify({ url }) });
      out(result, () => process.stdout.write('Downloaded ' + result.bytes + ' bytes to ' + result.path + ' (' + result.contentType + ').\n'));
      return;
    }
    throw new Error('Usage: agentic web <search|open|download>');
  }

  if (cmd === 'backup') {
    const outputPath = flagString(flags, 'output');
    if (!outputPath) throw new Error('Usage: agentic backup --output <backup-file-path>');
    const response = await apiRequest<{ format: string; version: number; createdAt: string; snapshot: DashboardSnapshot }>('/api/backup/export');
    const checksum = crypto.createHash('sha256').update(JSON.stringify(response.snapshot)).digest('hex');
    const target = path.resolve(outputPath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, JSON.stringify({ ...response, checksum }, null, 2), { flag: 'wx', mode: 0o600 });
    out({ path: target, checksum, createdAt: response.createdAt }, () => process.stdout.write('Backup created: ' + target + '\nChecksum: ' + checksum + '\nVault secrets and key material were not included.\n'));
    return;
  }

  if (cmd === 'restore') {
    const backupPath = positionals[1];
    if (!backupPath) throw new Error('Usage: agentic restore <backup-file-path> [--apply] [--no-settings] [--no-history]');
    const target = path.resolve(backupPath);
    const envelope = JSON.parse(await fs.readFile(target, 'utf8')) as { format?: string; version?: number; snapshot?: DashboardSnapshot; checksum?: string };
    if (envelope.format !== 'agentic-backup' || envelope.version !== 1 || !envelope.snapshot || typeof envelope.checksum !== 'string') throw new Error('Unsupported or malformed Agentic backup file.');
    const actual = crypto.createHash('sha256').update(JSON.stringify(envelope.snapshot)).digest('hex');
    const expected = Buffer.from(envelope.checksum, 'hex');
    const received = Buffer.from(actual, 'hex');
    if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) throw new Error('Backup checksum validation failed; the file may be damaged or modified.');
    const result = await apiRequest<{ preview: Record<string, unknown>; applied: boolean }>('/api/backup/restore', { method: 'POST', body: JSON.stringify({ snapshot: envelope.snapshot, dryRun: !flagBool(flags, 'apply'), includeSettings: !flagBool(flags, 'no-settings'), includeHistory: !flagBool(flags, 'no-history') }) });
    out(result, () => { process.stdout.write('Restore ' + (result.applied ? 'applied' : 'preview') + ' for ' + target + '.\n'); process.stdout.write(JSON.stringify(result.preview, null, 2) + '\n'); if (!result.applied) process.stdout.write('No changes were made. Re-run with --apply to restore.\n'); });
    return;
  }

  if (cmd === 'project') {
    if (!sub || sub === 'list') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      const project = { id: 'active', path: snap.settings.projectRootPath, active: true };
      out([project], () => process.stdout.write(`active  ${project.path}\n`));
      return;
    }
    if (sub === 'open' || sub === 'switch') {
      const projectPath = positionals[2];
      if (!projectPath) throw new Error(`Usage: agentic project ${sub} <project-path>`);
      const result = await apiRequest<{ projectRootPath: string }>('/api/project/open', {
        method: 'POST',
        body: JSON.stringify({ path: path.resolve(projectPath) }),
      });
      out(result, () => process.stdout.write(`Active project workspace: ${result.projectRootPath}\n`));
      return;
    }
    if (sub === 'scan') {
      const listing = await apiRequest<{ root: string; entries: Array<{ name: string; path: string; type: 'file' | 'directory'; size: number | null }> }>('/api/project/files');
      const manifestNames = ['package.json', 'bun.lock', 'bun.lockb', 'pnpm-lock.yaml', 'yarn.lock', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'Gemfile'];
      const manifests = listing.entries.filter((entry) => entry.type === 'file' && manifestNames.includes(entry.name));
      const details: Array<{ file: string; content: string }> = [];
      for (const manifest of manifests) {
        if (manifest.name !== 'package.json' && manifest.name !== 'pyproject.toml' && manifest.name !== 'Cargo.toml' && manifest.name !== 'go.mod' && manifest.name !== 'requirements.txt') continue;
        try {
          const params = new URLSearchParams({ path: manifest.path });
          const file = await apiRequest<{ content: string }>(`/api/project/file?${params.toString()}`);
          details.push({ file: manifest.path, content: file.content.slice(0, 12000) });
        } catch {
          // Keep the manifest inventory even if an individual file is unreadable.
        }
      }
      const packageManifest = details.find((item) => item.file === 'package.json');
      type ProjectPackageManifest = { name?: string; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      let packageData: ProjectPackageManifest | null = null;
      if (packageManifest) {
        try { packageData = JSON.parse(packageManifest.content) as ProjectPackageManifest; } catch { packageData = null; }
      }
      const result = {
        root: listing.root,
        rootEntries: listing.entries,
        manifests: manifests.map((item) => item.name),
        package: packageData ? { name: packageData.name ?? null, scripts: packageData.scripts ?? {}, dependencies: Object.keys(packageData.dependencies ?? {}), devDependencies: Object.keys(packageData.devDependencies ?? {}) } : null,
      };
      out(result, () => {
        process.stdout.write(`Project root: ${result.root}\n`);
        process.stdout.write(`Root entries: ${result.rootEntries.length}\n`);
        process.stdout.write(`Detected manifests: ${result.manifests.join(', ') || 'none'}\n`);
        if (result.package) {
          process.stdout.write(`Package: ${result.package.name ?? '(unnamed)'}\n`);
          process.stdout.write(`Scripts: ${Object.keys(result.package.scripts).join(', ') || 'none'}\n`);
          process.stdout.write(`Dependencies: ${result.package.dependencies.length} production, ${result.package.devDependencies.length} development\n`);
        }
      });
      return;
    }
    if (sub === 'init') {
      const result = await apiRequest<{ path: string; bytes: number; template: string }>('/api/project/init', {
        method: 'POST',
        body: JSON.stringify({ template: flagString(flags, 'template') ?? 'default' }),
      });
      out(result, () => process.stdout.write(`Initialized project guidance at ${result.path} (${result.bytes} bytes).\n`));
      return;
    }
    if (sub === 'info') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      const data = { projectRootPath: snap.settings.projectRootPath, permissions: snap.settings.projectPermissions };
      out(data, () => {
        process.stdout.write(`Project root: ${data.projectRootPath}\n`);
        process.stdout.write(`File reads/writes: ${data.permissions.allowFileReads ? 'enabled' : 'disabled'} / ${data.permissions.allowFileWrites ? 'enabled' : 'disabled'}\n`);
        process.stdout.write(`Command execution: ${data.permissions.allowCommandExecution ? 'enabled' : 'disabled'}\n`);
      });
      return;
    }
    if (sub === 'files') {
      const action = positionals[2];
      if (action === 'list') {
        const relativePath = positionals[3] ?? '';
        const params = new URLSearchParams();
        if (relativePath) params.set('path', relativePath);
        const data = await apiRequest<{ root: string; entries: Array<{ name: string; path: string; type: 'file' | 'directory'; size: number | null }> }>(`/api/project/files?${params.toString()}`);
        out(data, () => {
          process.stdout.write(`Project root: ${data.root}\n`);
          if (!data.entries.length) process.stdout.write('No visible entries.\n');
          for (const entry of data.entries) process.stdout.write(`${entry.type === 'directory' ? '[dir] ' : '[file]'} ${entry.path}${entry.size === null ? '' : ` (${entry.size} bytes)`}\n`);
        });
        return;
      }
      if (action === 'read') {
        const relativePath = positionals[3];
        if (!relativePath) throw new Error('Usage: agentic project files read <path>');
        const params = new URLSearchParams({ path: relativePath });
        const data = await apiRequest<{ path: string; content: string; size: number }>(`/api/project/file?${params.toString()}`);
        out(data, () => process.stdout.write(data.content.endsWith('\n') ? data.content : `${data.content}\n`));
        return;
      }
      if (action === 'write') {
        const relativePath = positionals[3];
        const content = flagString(flags, 'content');
        if (!relativePath || content === undefined) throw new Error('Usage: agentic project files write <path> --content <text>');
        const data = await apiRequest<{ path: string; bytes: number }>('/api/project/file', {
          method: 'PUT',
          body: JSON.stringify({ path: relativePath, content }),
        });
        out(data, () => process.stdout.write(`Wrote ${data.bytes} bytes to ${data.path}.\n`));
        return;
      }
      throw new Error('Usage: agentic project files <list|read|write>');
    }
    if (sub === 'command') {
      const command = positionals[2];
      const allowed = ['node-version', 'npm-version', 'project-build', 'project-lint', 'install-dependencies', 'git-status', 'git-diff'];
      if (!command || !allowed.includes(command)) throw new Error(`Usage: agentic project command <${allowed.join('|')}>`);
      const data = await apiRequest<{ command: string; exitCode: number; stdout: string; stderr: string; durationMs: number }>('/api/project/commands', {
        method: 'POST',
        body: JSON.stringify({ command }),
      });
      out(data, () => {
        process.stdout.write(`Command: ${data.command} (exit ${data.exitCode}, ${data.durationMs}ms)\n`);
        if (data.stdout) process.stdout.write(`${data.stdout}${data.stdout.endsWith('\n') ? '' : '\n'}`);
        if (data.stderr) process.stderr.write(`${data.stderr}${data.stderr.endsWith('\n') ? '' : '\n'}`);
      });
      if (data.exitCode !== 0) process.exitCode = 1;
      return;
    }
    throw new Error('Usage: agentic project <info|files|command>');
  }

  // Project build, test, lint and file search/diff
  if (cmd === 'build' || cmd === 'lint' || cmd === 'test') {
    const command = cmd === 'build' ? 'project-build' : cmd === 'lint' ? 'project-lint' : 'project-test';
    const result = await apiRequest<{ command: string; exitCode: number; stdout: string; stderr: string; durationMs: number }>('/api/project/commands', {
      method: 'POST',
      body: JSON.stringify({ command }),
    });
    out(result, () => {
      process.stdout.write(`${result.command}: exit ${result.exitCode} (${result.durationMs}ms)\n`);
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
    });
    if (result.exitCode !== 0) process.exitCode = 1;
    return;
  }

  if (cmd === 'files') {
    if (sub === 'diff') {
      const result = await apiRequest<{ command: string; exitCode: number; stdout: string; stderr: string; durationMs: number }>('/api/project/commands', {
        method: 'POST',
        body: JSON.stringify({ command: 'git-diff' }),
      });
      out(result, () => {
        if (result.stdout) process.stdout.write(result.stdout);
        if (result.stderr) process.stderr.write(result.stderr);
        if (!result.stdout && !result.stderr) process.stdout.write('No Git diff output.\n');
      });
      if (result.exitCode !== 0) process.exitCode = 1;
      return;
    }
    if (sub === 'search') {
      const query = positionals.slice(2).join(' ').trim();
      if (!query) throw new Error('Usage: agentic files search "<query>" [--path <directory>] [--glob <pattern>]');
      if (query.length > 500) throw new Error('Search query must be 500 characters or fewer.');
      const startPath = flagString(flags, 'path') ?? '';
      const glob = flagString(flags, 'glob')?.toLowerCase();
      const queue = [startPath];
      const matches: Array<{ path: string; line: number; preview: string }> = [];
      let inspected = 0;
      let inspectedBytes = 0;
      while (queue.length && inspected < 1000 && inspectedBytes < 20_000_000 && matches.length < 100) {
        const folder = queue.shift() ?? '';
        const params = new URLSearchParams();
        if (folder) params.set('path', folder);
        const listing = await apiRequest<{ entries: Array<{ path: string; type: 'file' | 'directory'; size: number | null }> }>(`/api/project/files?${params.toString()}`);
        for (const entry of listing.entries) {
          if (entry.type === 'directory') {
            queue.push(entry.path);
            continue;
          }
          if (inspected >= 1000 || inspectedBytes >= 20_000_000 || matches.length >= 100) break;
          if (entry.size !== null && (entry.size > 1_000_000 || inspectedBytes + entry.size > 20_000_000)) continue;
          if (glob && !(glob.startsWith('*.') ? entry.path.toLowerCase().endsWith(glob.slice(1)) : entry.path.toLowerCase().includes(glob.replace(/\*/g, '')))) continue;
          inspected += 1;
          try {
            const params = new URLSearchParams({ path: entry.path });
            const file = await apiRequest<{ content: string; size: number }>(`/api/project/file?${params.toString()}`);
            inspectedBytes += file.size;
            const lines = file.content.split(/\r?\n/);
            for (let index = 0; index < lines.length && matches.length < 100; index += 1) {
              if (lines[index].toLowerCase().includes(query.toLowerCase())) {
                matches.push({ path: entry.path, line: index + 1, preview: lines[index].trim().slice(0, 240) });
              }
            }
          } catch {
            // Skip files that become unavailable or cannot be decoded.
          }
        }
      }
      const truncated = queue.length > 0 || inspected >= 1000 || inspectedBytes >= 20_000_000 || matches.length >= 100;
      out({ query, inspectedFiles: inspected, inspectedBytes, truncated, matches }, () => {
        if (!matches.length) process.stdout.write(`No matches found in ${inspected} files.\n`);
        for (const match of matches) process.stdout.write(`${match.path}:${match.line}: ${match.preview}\n`);
        if (truncated) process.stderr.write('Search output was capped at 1,000 files, 20 MB, or 100 matches. Narrow the path or pattern to inspect more.\n');
      });
      return;
    }
    throw new Error('Usage: agentic files <search|diff>');
  }

  // Persistent local interactive chat sessions
  if (cmd === 'chat') {
    const sessionDirectory = path.join(os.homedir(), '.agentic', 'sessions');
    await fs.mkdir(sessionDirectory, { recursive: true, mode: 0o700 });
    let sessionId: string;
    let createdAt: string;
    let messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];
    if (sub === 'resume') {
      sessionId = positionals[2] ?? '';
      if (!/^chat_[a-f0-9-]{36}$/i.test(sessionId)) throw new Error('Usage: agentic chat resume <session-id>');
      const sessionFile = path.join(sessionDirectory, `${sessionId}.json`);
      const raw = JSON.parse(await fs.readFile(sessionFile, 'utf8')) as { id?: unknown; createdAt?: unknown; messages?: unknown };
      if (raw.id !== sessionId || !Array.isArray(raw.messages)) throw new Error('The saved chat session is invalid or has an unexpected format.');
      messages = raw.messages.filter((item): item is { role: 'user' | 'assistant'; content: string } =>
        !!item && typeof item === 'object' &&
        ((item as { role?: unknown }).role === 'user' || (item as { role?: unknown }).role === 'assistant') &&
        typeof (item as { content?: unknown }).content === 'string',
      ).slice(-40);
      createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString();
    } else if (!sub) {
      sessionId = `chat_${crypto.randomUUID()}`;
      createdAt = new Date().toISOString();
    } else {
      throw new Error('Usage: agentic chat | agentic chat resume <session-id>');
    }
    const sessionFile = path.join(sessionDirectory, `${sessionId}.json`);
    const trimHistory = () => {
      messages = messages.slice(-40);
      while (messages.length > 1 && messages.reduce((total, message) => total + message.content.length, 0) > 75_000) {
        messages.shift();
      }
    };
    const saveSession = async () => {
      trimHistory();
      const session = { id: sessionId, createdAt, updatedAt: new Date().toISOString(), messages };
      await fs.writeFile(sessionFile, JSON.stringify(session, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    };
    await saveSession();
    process.stdout.write(`Agentic chat session: ${sessionId}\nType /exit to end this terminal session. The conversation is saved locally.\n\n`);
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
    try {
      for await (const line of rl) {
        const input = String(line).trim();
        if (!input) continue;
        if (input === '/exit' || input === '/quit') break;
        if (input.length > 30_000) {
          process.stderr.write('A single chat message is limited to 30,000 characters.\n');
          continue;
        }
        if (input === '/clear') {
          messages = [];
          await saveSession();
          process.stdout.write('Conversation context cleared.\n');
          continue;
        }
        messages.push({ role: 'user', content: input });
        messages = messages.slice(-40);
        await saveSession();
        try {
          const result = await apiRequest<{
            ok: boolean;
            answer: string | null;
            error: string | null;
            model: { displayName: string };
            usage: { totalTokens: number; latencyMs: number };
          }>('/api/assistant/ask', {
            method: 'POST',
            body: JSON.stringify({
              messages,
              systemPrompt: 'You are Agentic Systems, a precise and context-aware software engineering assistant. Maintain continuity across the supplied conversation. Be clear about uncertainty and do not claim to execute actions you have not performed.',
              modelId: flagString(flags, 'model'),
            }),
          });
          if (!result.ok || !result.answer) {
            process.stderr.write(`Assistant error: ${result.error ?? 'No answer returned.'}\n`);
            continue;
          }
          messages.push({ role: 'assistant', content: result.answer.slice(0, 30_000) });
          trimHistory();
          await saveSession();
          process.stdout.write(`\nAgentic: ${result.answer}\n`);
          process.stdout.write(`[${result.model.displayName} · ${result.usage.totalTokens} tokens · ${result.usage.latencyMs}ms]\n\n`);
        } catch (error) {
          process.stderr.write(`Request failed: ${error instanceof Error ? error.message : String(error)}\n`);
        }
      }
    } finally {
      rl.close();
      await saveSession();
    }
    process.stdout.write(`Chat session saved: ${sessionId}\n`);
    return;
  }

  // Single-turn model assistance, project review and debugging
  if (cmd === 'ask' || cmd === 'review' || cmd === 'debug') {
    let prompt = '';
    let systemPrompt = 'You are Agentic Systems, a precise software engineering assistant. Base conclusions on supplied context and identify uncertainty.';
    if (cmd === 'ask') {
      prompt = positionals.slice(1).join(' ').trim();
      if (!prompt) throw new Error('Usage: agentic ask "<question>" [--model <model-id>]');
    } else if (cmd === 'review') {
      const filePath = flagString(flags, 'path');
      let context = '';
      if (filePath) {
        const params = new URLSearchParams({ path: filePath });
        const file = await apiRequest<{ content: string }>(`/api/project/file?${params.toString()}`);
        context = `File: ${filePath}\n\n${file.content.slice(0, 24_000)}`;
      } else {
        const diff = await apiRequest<{ stdout: string; stderr: string; exitCode: number }>('/api/project/commands', {
          method: 'POST',
          body: JSON.stringify({ command: 'git-diff' }),
        });
        context = diff.stdout.slice(0, 24_000);
        if (!context.trim()) throw new Error('No Git diff is available to review. Supply --path <file-path> to review a file.');
      }
      systemPrompt = 'You are a senior software reviewer. Prioritize concrete correctness bugs, security risks, regressions, and missing tests. Do not invent issues. Cite file paths and line references when available. Put the most important findings first.';
      prompt = `Review the following project change. Report actionable findings, severity, rationale, and recommended fixes. If there are no material findings, say so clearly.\n\n${context}`;
    } else {
      const problem = positionals.slice(1).join(' ').trim();
      if (!problem) throw new Error('Usage: agentic debug "<problem>" [--path <file-path>] [--model <model-id>]');
      const filePath = flagString(flags, 'path');
      let context = '';
      if (filePath) {
        const params = new URLSearchParams({ path: filePath });
        const file = await apiRequest<{ content: string }>(`/api/project/file?${params.toString()}`);
        context = `\n\nRelevant file (${filePath}):\n${file.content.slice(0, 24_000)}`;
      }
      systemPrompt = 'You are a debugging engineer. Trace likely causes from evidence, distinguish confirmed facts from hypotheses, and propose the smallest safe diagnostic or corrective steps. Do not claim to have run code.';
      prompt = `Debug this problem: ${problem}${context}`;
    }
    const result = await apiRequest<{
      ok: boolean;
      answer: string | null;
      error: string | null;
      model: { displayName: string; provider: string; modelId: string };
      usage: { totalTokens: number; costUsd: number | null; latencyMs: number };
    }>('/api/assistant/ask', {
      method: 'POST',
      body: JSON.stringify({ prompt, systemPrompt, modelId: flagString(flags, 'model') }),
    });
    out(result, () => {
      if (result.answer) process.stdout.write(`${result.answer}\n`);
      if (result.error) process.stderr.write(`Assistant error: ${result.error}\n`);
      process.stdout.write(`Model: ${result.model.displayName} | ${result.usage.totalTokens} tokens | ${result.usage.latencyMs}ms\n`);
    });
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'resource') {
    if (sub !== 'list') throw new Error('Usage: agentic resource list');
    const result = await apiRequest<{ resources: Array<{ path: string; name: string; type: 'file' | 'directory'; size: number | null }> }>('/api/resources');
    out(result.resources, () => {
      if (!result.resources.length) process.stdout.write('No project resources found in .agentic/resources.\n');
      for (const resource of result.resources) process.stdout.write(`${resource.type === 'directory' ? '[dir] ' : '[file] '}${resource.path}${resource.size === null ? '' : ` (${resource.size} bytes)`}\n`);
    });
    return;
  }

  // Multimodal project media perception
  if (cmd === 'media') {
    const action = sub;
    const mediaPath = positionals[2];
    if (!action || !mediaPath || !['inspect', 'image', 'video', 'audio'].includes(action)) {
      throw new Error('Usage: agentic media <inspect|image|video|audio> <file-path> "<question>" [--model <model-id>]');
    }
    const prompt = flagString(flags, 'prompt') ?? (
      positionals.slice(3).join(' ').trim() ||
      (action === 'audio' ? 'Transcribe and analyze the audio. Identify speech, speakers where distinguishable, and relevant sounds.' : action === 'video' ? 'Analyze the video sequence. Describe events in order and cite timestamps when available.' : action === 'image' ? 'Describe the image in detail, separating visible facts from interpretation.' : 'Analyze this media and report observable details, important content, and uncertainty.')
    );
    const result = await apiRequest<{
      ok: boolean;
      path: string;
      mediaType: string;
      note: string;
      model: { id: string; provider: string; modelId: string; displayName: string };
      analysis: string | null;
      error: string | null;
      usage: { inputTokens: number; outputTokens: number; totalTokens: number; costUsd: number | null; latencyMs: number };
    }>('/api/media/inspect', {
      method: 'POST',
      body: JSON.stringify({ path: mediaPath, prompt, modelId: flagString(flags, 'model') }),
    });
    out(result, () => {
      process.stdout.write(`Media: ${result.path} (${result.mediaType})\n`);
      process.stdout.write(`Model: ${result.model.displayName} [${result.model.provider}]\n`);
      process.stdout.write(`${result.note}\n\n`);
      if (result.analysis) process.stdout.write(`${result.analysis}\n`);
      if (result.error) process.stderr.write(`Perception error: ${result.error}\n`);
      process.stdout.write(`Usage: ${result.usage.totalTokens} tokens, ${result.usage.latencyMs}ms\n`);
    });
    if (!result.ok) process.exitCode = 1;
    return;
  }

  // Diagnostics and data export
  if (cmd === 'doctor') {
    const health = await apiRequest<{ ok: boolean; serverTime: string; runtime: string }>('/api/health');
    const runtime = await apiRequest<{ running: boolean; queuedTasks: number; activeTasks: number; activeAgents: number }>('/api/runtime');
    const snapshot = await apiRequest<DashboardSnapshot>('/api/state');
    const checks: Array<{ name: string; status: 'pass' | 'warn' | 'fail'; detail: string }> = [
      { name: 'API server', status: health.ok ? 'pass' : 'fail', detail: health.ok ? `Reachable at ${baseUrl}` : 'Health check failed.' },
      { name: 'Agent runtime', status: runtime.running ? 'pass' : 'fail', detail: `${runtime.activeAgents} active agent(s), ${runtime.queuedTasks} queued task(s), ${runtime.activeTasks} active task(s).` },
      { name: 'Provider credentials', status: snapshot.credentials.some((credential) => credential.enabled) ? 'pass' : 'warn', detail: `${snapshot.credentials.filter((credential) => credential.enabled).length} enabled credential(s).` },
      { name: 'Enabled models', status: snapshot.models.some((model) => model.enabled) ? 'pass' : 'warn', detail: `${snapshot.models.filter((model) => model.enabled).length} enabled model(s).` },
      { name: 'Project root', status: snapshot.settings.projectRootPath ? 'pass' : 'fail', detail: snapshot.settings.projectRootPath || 'No project root is configured.' },
      { name: 'File read permission', status: snapshot.settings.projectPermissions.allowFileReads ? 'pass' : 'warn', detail: snapshot.settings.projectPermissions.allowFileReads ? 'Enabled' : 'Disabled in Settings.' },
      { name: 'File write permission', status: snapshot.settings.projectPermissions.allowFileWrites ? 'pass' : 'warn', detail: snapshot.settings.projectPermissions.allowFileWrites ? 'Enabled' : 'Disabled in Settings.' },
      { name: 'Command execution permission', status: snapshot.settings.projectPermissions.allowCommandExecution ? 'pass' : 'warn', detail: snapshot.settings.projectPermissions.allowCommandExecution ? 'Enabled' : 'Disabled in Settings.' },
    ];
    if (flagBool(flags, 'deep')) {
      for (const command of ['node-version', 'npm-version']) {
        try {
          const result = await apiRequest<{ exitCode: number; stdout: string; stderr: string }>(
            '/api/project/commands',
            { method: 'POST', body: JSON.stringify({ command }) },
          );
          checks.push({ name: command, status: result.exitCode === 0 ? 'pass' : 'fail', detail: (result.stdout || result.stderr).trim() || `exit ${result.exitCode}` });
        } catch (error) {
          checks.push({ name: command, status: 'warn', detail: error instanceof Error ? error.message : String(error) });
        }
      }
    }
    const result = { ok: checks.every((check) => check.status !== 'fail'), checks };
    out(result, () => {
      for (const check of checks) process.stdout.write(`[${check.status.toUpperCase()}] ${check.name}: ${check.detail}\n`);
    });
    if (!result.ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'diagnostics') {
    const [health, runtime, snapshot] = await Promise.all([
      apiRequest<{ ok: boolean; serverTime: string }>('/api/health'),
      apiRequest<{ running: boolean; queuedTasks: number; activeTasks: number; activeAgents: number }>('/api/runtime'),
      apiRequest<DashboardSnapshot>('/api/state'),
    ]);
    const report = {
      generatedAt: new Date().toISOString(),
      server: { baseUrl, health },
      runtime,
      project: {
        root: flagBool(flags, 'redact') ? '<redacted>' : snapshot.settings.projectRootPath,
        permissions: snapshot.settings.projectPermissions,
      },
      providers: snapshot.credentials.map(({ id, provider, name, enabled, status }) => ({ id, provider, name, enabled, status })),
      models: snapshot.models.map(({ id, provider, modelId, displayName, enabled, priority }) => ({ id, provider, modelId, displayName, enabled, priority })),
      counts: {
        objectives: snapshot.objectives.length,
        tasks: snapshot.tasks.length,
        agents: snapshot.agents.length,
        logs: snapshot.agentLogs.length,
        activity: snapshot.activity.length,
        usageRecords: snapshot.usage.length,
      },
    };
    const output = flagString(flags, 'output');
    if (output) {
      const target = path.resolve(output);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, JSON.stringify(report, null, 2) + '\n', 'utf8');
      process.stdout.write(`Diagnostic report written to ${target}.\n`);
    } else {
      out(report, () => process.stdout.write(`${JSON.stringify(report, null, 2)}\n`));
    }
    return;
  }

  if (cmd === 'export') {
    const kind = sub;
    const output = flagString(flags, 'output');
    const format = flagString(flags, 'format') || 'json';
    if (!['logs', 'usage', 'activity', 'report'].includes(kind || '') || !output) {
      throw new Error('Usage: agentic export <logs|usage|activity|report> --output <file> [--format <json|csv|markdown>]');
    }
    if (!['json', 'csv', 'markdown'].includes(format)) throw new Error('--format must be json, csv, or markdown.');
    const snapshot = await apiRequest<DashboardSnapshot>('/api/state');
    const data: unknown = kind === 'logs' ? snapshot.agentLogs : kind === 'usage' ? snapshot.usage : kind === 'activity' ? snapshot.activity : {
      generatedAt: new Date().toISOString(),
      runtime: await apiRequest('/api/runtime'),
      counts: { objectives: snapshot.objectives.length, tasks: snapshot.tasks.length, agents: snapshot.agents.length, logs: snapshot.agentLogs.length, activity: snapshot.activity.length, usage: snapshot.usage.length },
      tasks: snapshot.tasks,
      agents: snapshot.agents,
    };
    let content: string;
    if (format === 'json') {
      content = JSON.stringify(data, null, 2) + '\n';
    } else {
      const rows = Array.isArray(data) ? data as Array<Record<string, unknown>> : [data as Record<string, unknown>];
      const keys = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
      const cell = (value: unknown) => String(value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : value).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
      if (format === 'csv') {
        const csvCell = (value: unknown) => `"${String(value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : value).replace(/"/g, '""')}"`;
        content = [keys.map(csvCell).join(','), ...rows.map((row) => keys.map((key) => csvCell(row[key])).join(','))].join('\n') + '\n';
      } else {
        content = [`# Agentic export: ${kind}`, '', `Generated: ${new Date().toISOString()}`, '', `| ${keys.join(' | ')} |`, `| ${keys.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${keys.map((key) => cell(row[key])).join(' | ')} |`)].join('\n') + '\n';
      }
    }
    const target = path.resolve(output);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, 'utf8');
    process.stdout.write(`Exported ${kind} as ${format} to ${target}.\n`);
    return;
  }

  // Agent Skills
  if (cmd === 'skills' || cmd === 'skill') {
    if (!sub || sub === 'list') {
      const result = await apiRequest<{ skills: Array<{ name: string; description: string; directory: string; source: string }> }>('/api/skills');
      const source = flagString(flags, 'source');
      const skills = source ? result.skills.filter((skill) => skill.source === source) : result.skills;
      out(skills, () => {
        if (!skills.length) process.stdout.write('No installed Agent Skills matched.\n');
        for (const skill of skills) process.stdout.write(`${skill.name}  [${skill.source}]  ${skill.description}\n`);
      });
      return;
    }
    if (sub === 'search') {
      const query = positionals.slice(2).join(' ').trim().toLowerCase();
      if (!query) throw new Error('Usage: agentic skills search "<query>"');
      const result = await apiRequest<{ skills: Array<{ name: string; description: string; directory: string; source: string }> }>('/api/skills');
      const matches = result.skills.filter((skill) => `${skill.name} ${skill.description}`.toLowerCase().includes(query));
      out(matches, () => {
        if (!matches.length) process.stdout.write('No matching installed skills found.\n');
        for (const skill of matches) process.stdout.write(`${skill.name}  ${skill.description}\n`);
      });
      return;
    }
    const name = positionals[2];
    if (!name) throw new Error(`Skill name required for "skills ${sub}".`);
    if (sub === 'read') {
      const result = await apiRequest<{ skill: { name: string; description: string; source: string }; instructions: string; files: string[] }>(`/api/skills/${encodeURIComponent(name)}`);
      out(result, () => {
        process.stdout.write(`# ${result.skill.name}\n${result.skill.description}\n\n`);
        process.stdout.write(result.instructions);
        if (!result.instructions.endsWith('\n')) process.stdout.write('\n');
        process.stdout.write(`\nFiles (${result.files.length}):\n`);
        for (const file of result.files) process.stdout.write(`  ${file}\n`);
      });
      return;
    }
    if (sub === 'resource') {
      const relativePath = positionals[3];
      if (!relativePath) throw new Error('Usage: agentic skills resource <skill-name> <relative-path>');
      const params = new URLSearchParams({ path: relativePath });
      const result = await apiRequest<{ path: string; content: string }>(`/api/skills/${encodeURIComponent(name)}/resources?${params.toString()}`);
      out(result, () => process.stdout.write(result.content.endsWith('\n') ? result.content : `${result.content}\n`));
      return;
    }
    if (sub === 'install') {
      const url = name;
      if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?\/?$/.test(url)) {
        throw new Error('Usage: agentic skills install https://github.com/<owner>/<repository> [--path <subdirectory>]');
      }
      const result = await apiRequest<{ installed: string[]; destination: string }>('/api/skills/install', {
        method: 'POST',
        body: JSON.stringify({ url, path: flagString(flags, 'path') ?? '' }),
      });
      out(result, () => process.stdout.write(`Installed ${result.installed.join(', ')} into ${result.destination}.\n`));
      return;
    }
    if (sub === 'dependencies') {
      if (!flagBool(flags, 'install')) {
        const result = await apiRequest<{ skill: { name: string }; files: string[] }>(`/api/skills/${encodeURIComponent(name)}`);
        out(result, () => {
          process.stdout.write(`Skill: ${result.skill.name}\nFiles:\n`);
          for (const file of result.files.filter((item) => /(^|\/)(package\.json|requirements\.txt|pyproject\.toml)$/.test(item))) process.stdout.write(`  ${file}\n`);
          process.stdout.write('Use --install to install declared dependencies.\n');
        });
        return;
      }
      const result = await apiRequest<{ skill: string; steps: Array<{ label: string; exitCode: number; stdout: string; stderr: string }> }>(`/api/skills/${encodeURIComponent(name)}/dependencies`, { method: 'POST' });
      out(result, () => {
        for (const step of result.steps) {
          process.stdout.write(`${step.label}: exit ${step.exitCode}\n`);
          if (step.stdout) process.stdout.write(step.stdout);
          if (step.stderr) process.stderr.write(step.stderr);
        }
      });
      if (result.steps.some((step) => step.exitCode !== 0)) process.exitCode = 1;
      return;
    }
    if (sub === 'run') {
      const scriptPath = positionals[3];
      if (!scriptPath) throw new Error('Usage: agentic skills run <skill-name> <scripts/path> [--arg <value> ...]');
      const result = await apiRequest<{ script: string; exitCode: number; stdout: string; stderr: string; durationMs: number }>(`/api/skills/${encodeURIComponent(name)}/scripts`, {
        method: 'POST',
        body: JSON.stringify({ path: scriptPath, args: flagList(flags, 'arg') }),
      });
      out(result, () => {
        process.stdout.write(`Script ${result.script} exited ${result.exitCode} (${result.durationMs}ms).\n`);
        if (result.stdout) process.stdout.write(result.stdout);
        if (result.stderr) process.stderr.write(result.stderr);
      });
      if (result.exitCode !== 0) process.exitCode = 1;
      return;
    }
    throw new Error('Usage: agentic skills <list|search|read|resource|install|dependencies|run>');
  }

  // Autonomous objective execution and resumable task work
  if (cmd === 'run') {
    const title = positionals.slice(1).join(' ').trim();
    if (!title) throw new Error('Usage: agentic run "<instruction>" [--desc <description>] [--model <id>] [--task "<title>" ...] [--background] [--timeout <seconds>]');
    const timeoutRaw = flagString(flags, 'timeout');
    const timeoutSeconds = timeoutRaw === undefined ? 3600 : Number(timeoutRaw);
    if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 86400) {
      throw new Error('--timeout must be a whole number from 1 to 86400 seconds.');
    }
    const manualTasks = flagList(flags, 'task').map((taskTitle) => ({ title: taskTitle }));
    const modelId = await selectDecompositionModel(flagString(flags, 'model'));
    if (!modelId && manualTasks.length === 0) {
      throw new Error('No enabled model is available for automatic task decomposition. Configure a model or supply one or more --task values.');
    }
    const created = await apiRequest<{
      objective: DashboardSnapshot['objectives'][number];
      tasks: DashboardSnapshot['tasks'];
      decompositionError: string | null;
    }>('/api/objectives', {
      method: 'POST',
      body: JSON.stringify({
        title,
        description: flagString(flags, 'desc') || '',
        decomposeWithModelId: modelId,
        manualTasks,
      }),
    });
    if (flagBool(flags, 'background') || created.tasks.length === 0) {
      out(created, () => {
        process.stdout.write(`Created objective ${created.objective.id}: ${created.objective.title}\n`);
        process.stdout.write(`Tasks created: ${created.tasks.length}\n`);
        if (created.decompositionError) process.stderr.write(`Decomposition notice: ${created.decompositionError}\n`);
      });
      return;
    }
    const ids = new Set(created.tasks.map((task) => task.id));
    const startedAt = Date.now();
    let previous = '';
    while (Date.now() - startedAt < timeoutSeconds * 1000) {
      const snapshot = await apiRequest<DashboardSnapshot>('/api/state');
      const tasks = snapshot.tasks.filter((task) => ids.has(task.id));
      const summary = tasks.map((task) => `${task.id}:${task.status}`).join('|');
      if (summary !== previous) {
        process.stdout.write(`Objective ${created.objective.id}: ${tasks.map((task) => `${task.title} [${task.status}]`).join('; ')}\n`);
        previous = summary;
      }
      if (tasks.length === created.tasks.length && tasks.every((task) => ['completed', 'failed', 'blocked'].includes(task.status))) {
        const failed = tasks.filter((task) => task.status !== 'completed');
        if (failed.length) process.exitCode = 1;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    process.stderr.write(`Timed out waiting for objective ${created.objective.id}. Work remains available through "agentic work list" and "agentic work follow".\n`);
    process.exitCode = 1;
    return;
  }

  if (cmd === 'work') {
    const workId = positionals[2];
    if (!sub || sub === 'list') {
      const snapshot = await apiRequest<DashboardSnapshot>('/api/state');
      const statusFilter = flagString(flags, 'status');
      const tasks = statusFilter ? snapshot.tasks.filter((task) => task.status === statusFilter) : snapshot.tasks;
      out({ objectives: snapshot.objectives, tasks }, () => {
        if (!snapshot.objectives.length && !tasks.length) process.stdout.write('No autonomous work found.\n');
        for (const objective of snapshot.objectives) {
          const related = tasks.filter((task) => task.objectiveId === objective.id);
          process.stdout.write(`Objective ${objective.id}: ${objective.title} (${related.length} matching task(s))\n`);
        }
        for (const task of tasks) {
          process.stdout.write(`  ${task.id}  ${task.status}  ${task.title}\n`);
          if (task.dispatchReason) process.stdout.write(`    Waiting: ${task.dispatchReason}\n`);
        }
      });
      return;
    }
    if (!workId) throw new Error(`Usage: agentic work ${sub} <objective-or-task-id>`);
    const snapshot = await apiRequest<DashboardSnapshot>('/api/state');
    const selectedTasks = snapshot.tasks.filter((task) => task.id === workId || task.objectiveId === workId);
    if (!selectedTasks.length) throw new Error(`No task or objective found for "${workId}".`);
    if (sub === 'resume') {
      const changed: string[] = [];
      for (const task of selectedTasks) {
        if (task.status === 'failed' || task.status === 'blocked') {
          await apiRequest(`/api/tasks/${encodeURIComponent(task.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'queued', lastError: null }),
          });
          changed.push(task.id);
        }
      }
      out({ workId, requeued: changed }, () => {
        if (changed.length) process.stdout.write(`Requeued ${changed.length} task(s): ${changed.join(', ')}\n`);
        else process.stdout.write('No blocked or failed tasks needed resuming.\n');
      });
      return;
    }
    if (sub === 'cancel') {
      const active = selectedTasks.filter((task) => task.status === 'in-progress');
      if (active.length) throw new Error(`Cannot cancel work while task(s) are actively executing: ${active.map((task) => task.id).join(', ')}. Active-task interruption is not supported yet.`);
      const cancellable = selectedTasks.filter((task) => task.status === 'queued' || task.status === 'blocked');
      for (const task of cancellable) {
        await apiRequest(`/api/tasks/${encodeURIComponent(task.id)}`, { method: 'DELETE' });
      }
      out({ workId, removedQueuedTasks: cancellable.map((task) => task.id) }, () => {
        process.stdout.write(`Removed ${cancellable.length} queued/blocked task(s). Completed and failed task history was left unchanged.\n`);
      });
      return;
    }
    if (sub === 'follow') {
      const ids = new Set(selectedTasks.map((task) => task.id));
      const timeoutRaw = flagString(flags, 'timeout');
      const timeoutSeconds = timeoutRaw === undefined ? 3600 : Number(timeoutRaw);
      if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 86400) {
        throw new Error('--timeout must be a whole number from 1 to 86400 seconds.');
      }
      const startedAt = Date.now();
      let previous = '';
      while (Date.now() - startedAt < timeoutSeconds * 1000) {
        const current = await apiRequest<DashboardSnapshot>('/api/state');
        const tasks = current.tasks.filter((task) => ids.has(task.id));
        const summary = tasks.map((task) => `${task.id}:${task.status}`).join('|');
        if (summary !== previous) {
          for (const task of tasks) process.stdout.write(`${task.id}  ${task.status}  ${task.title}\n`);
          previous = summary;
        }
        if (tasks.length === ids.size && tasks.every((task) => ['completed', 'failed', 'blocked'].includes(task.status))) {
          if (tasks.some((task) => task.status !== 'completed')) process.exitCode = 1;
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      process.stderr.write(`Timed out following work "${workId}".\n`);
      process.exitCode = 1;
      return;
    }
    throw new Error('Usage: agentic work <list|resume|cancel|follow>');
  }

  // Health
  if (cmd === 'health') {
    const data = await apiRequest<{ ok: boolean; serverTime: string }>('/api/health');
    out(data, () => process.stdout.write(`ok (${data.serverTime})\n`));
    return;
  }

  // Status / Overview
  if (cmd === 'status' || cmd === 'overview') {
    const snap = await apiRequest<DashboardSnapshot>('/api/state');
    const m = computeOverviewMetrics(snap);
    out({ metrics: m, environment: snap.environment }, () => {
      process.stdout.write(`Runtime health:       ${m.runtimeHealth}\n`);
      process.stdout.write(`Active / idle agents: ${m.activeAgents} / ${m.idleAgents} (limit ${snap.settings.runtime.maxConcurrentAgents})\n`);
      process.stdout.write(`Tasks (q/ip/c/f/b):   ${m.queuedTasks} / ${m.inProgressTasks} / ${m.completedTasks} / ${m.failedTasks} / ${m.blockedTasks}\n`);
      process.stdout.write(`Tokens consumed:      ${formatTokens(m.totalTokensConsumed)} (${m.totalRequests} requests)\n`);
      process.stdout.write(`Providers / models:   ${m.connectedProviders}/${m.totalCredentials} connected · ${m.enabledModels}/${m.totalModels} enabled\n`);
      process.stdout.write(`Agent log entries:    ${snap.agentLogs.length}\n`);
      process.stdout.write(`Vault backend:        ${snap.environment.credentialStorageBackend}\n`);
    });
    return;
  }

  // Setup / Onboarding
  if (cmd === 'setup') {
    if (sub === 'reset') {
      const snap = await apiRequest<DashboardSnapshot>('/api/onboarding/reset', { method: 'POST' });
      out(snap, () => process.stdout.write('Setup wizard re-opened.\n'));
      return;
    }
    if (sub === 'complete') {
      const current = await apiRequest<DashboardSnapshot>('/api/state');
      const rt = current.settings.runtime;
      const runtime = {
        ...rt,
        maxConcurrentAgents: Number(flagString(flags, 'max-agents') ?? rt.maxConcurrentAgents),
        maxInstancesPerModel: Number(flagString(flags, 'max-per-model') ?? rt.maxInstancesPerModel),
        autoSpawn: flagString(flags, 'auto-spawn') !== undefined ? flagString(flags, 'auto-spawn') === 'true' : rt.autoSpawn,
        autoRoleSwitch: flagString(flags, 'auto-role-switch') !== undefined ? flagString(flags, 'auto-role-switch') === 'true' : rt.autoRoleSwitch,
        persistentRecovery: flagString(flags, 'persistent-recovery') !== undefined ? flagString(flags, 'persistent-recovery') === 'true' : rt.persistentRecovery,
        idleRetirement: flagString(flags, 'idle-retirement') !== undefined ? flagString(flags, 'idle-retirement') === 'true' : rt.idleRetirement,
      };
      const snap = await apiRequest<DashboardSnapshot>('/api/onboarding/complete', {
        method: 'POST',
        body: JSON.stringify({ runtime }),
      });
      out(snap, () => process.stdout.write('Setup completed.\n'));
      return;
    }
    throw new Error('Usage: agentic setup <complete|reset>');
  }

  // Credentials
  if (cmd === 'cred' || cmd === 'credential' || cmd === 'credentials') {
    if (!sub || sub === 'list') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      out(snap.credentials, () => {
        if (snap.credentials.length === 0) {
          process.stdout.write('No credentials configured.\n');
          return;
        }
        for (const c of snap.credentials) {
          process.stdout.write(`${c.id}  ${c.provider}  ${c.status}  p=${c.priority}  ${c.name}  (${c.maskedKey})\n`);
        }
      });
      return;
    }
    if (sub === 'add') {
      const provider = flagString(flags, 'provider') as ProviderKind | undefined;
      const name = flagString(flags, 'name');
      if (!provider || !PROVIDER_CATALOG.some((p) => p.kind === provider)) {
        throw new Error(`--provider is required (${PROVIDER_CATALOG.map((p) => p.kind).join(', ')}).`);
      }
      if (!name) throw new Error('--name is required.');
      const apiKey = await resolveApiKey(flags);
      const priorityRaw = flagString(flags, 'priority');
      const res = await apiRequest<{
        credential: DashboardSnapshot['credentials'][number];
        verification: { ok: boolean; error: string | null; modelsAdded: number; latencyMs: number } | null;
      }>('/api/credentials', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          name,
          apiKey,
          baseUrl: flagString(flags, 'base-url') ?? '',
          priority: priorityRaw ? Number(priorityRaw) : 10,
          enabled: !flagBool(flags, 'disabled'),
          verifyNow: !flagBool(flags, 'no-verify'),
        }),
      });
      out(res, () => {
        process.stdout.write(`Saved credential ${res.credential.id} (${res.credential.maskedKey}) · status: ${res.credential.status}\n`);
        if (res.verification) {
          process.stdout.write(
            res.verification.ok
              ? `Verified in ${res.verification.latencyMs}ms · ${res.verification.modelsAdded} new model(s) discovered.\n`
              : `Verification failed: ${res.verification.error}\n`,
          );
        }
      });
      return;
    }
    const id = positionals[2];
    if (!id) throw new Error(`Credential ID required for "cred ${sub}".`);
    if (sub === 'verify') {
      const res = await apiRequest<{ ok: boolean; error: string | null; latencyMs: number; modelsReturned: number; modelsAdded: number }>(
        `/api/credentials/${encodeURIComponent(id)}/verify`,
        { method: 'POST' },
      );
      out(res, () =>
        process.stdout.write(
          res.ok
            ? `Verified in ${res.latencyMs}ms (${res.modelsReturned} returned, ${res.modelsAdded} new).\n`
            : `Verification failed: ${res.error}\n`,
        ),
      );
      return;
    }
    if (sub === 'enable' || sub === 'disable') {
      const res = await apiRequest<{ credential: DashboardSnapshot['credentials'][number] }>(
        `/api/credentials/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ enabled: sub === 'enable' }) },
      );
      out(res.credential, () => process.stdout.write(`${res.credential.id} → ${res.credential.status}\n`));
      return;
    }
    if (sub === 'update') {
      const patch: Record<string, unknown> = {};
      if (flagString(flags, 'name')) patch.name = flagString(flags, 'name');
      if (flagString(flags, 'priority')) patch.priority = Number(flagString(flags, 'priority'));
      if (flagString(flags, 'base-url') !== undefined) patch.baseUrl = flagString(flags, 'base-url');
      if (flagBool(flags, 'key-stdin') || flagString(flags, 'key-env') || flagString(flags, 'key')) {
        patch.apiKey = await resolveApiKey(flags);
      }
      const res = await apiRequest<{ credential: DashboardSnapshot['credentials'][number] }>(
        `/api/credentials/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify(patch) },
      );
      out(res.credential, () => process.stdout.write(`Updated ${res.credential.id} (${res.credential.maskedKey})\n`));
      return;
    }
    if (sub === 'delete') {
      await apiRequest(`/api/credentials/${encodeURIComponent(id)}`, { method: 'DELETE' });
      out({ deleted: id }, () => process.stdout.write(`Deleted credential ${id}.\n`));
      return;
    }
    throw new Error(`Unknown cred subcommand: ${sub}`);
  }

  // Models
  if (cmd === 'model' || cmd === 'models') {
    if (!sub || sub === 'list') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      out(snap.models, () => {
        if (snap.models.length === 0) {
          process.stdout.write('No models registered.\n');
          return;
        }
        for (const m of snap.models) {
          process.stdout.write(`${m.id}  ${m.enabled ? 'enabled ' : 'disabled'}  ${m.provider}  ${m.modelId}  (${m.displayName})\n`);
        }
      });
      return;
    }
    if (sub === 'discover') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      const results: Array<{ id: string; ok: boolean; modelsAdded?: number; error?: string | null }> = [];
      for (const c of snap.credentials.filter((x) => x.enabled)) {
        try {
          const res = await apiRequest<{ ok: boolean; modelsAdded: number; error: string | null }>(
            `/api/credentials/${encodeURIComponent(c.id)}/verify`,
            { method: 'POST' },
          );
          results.push({ id: c.id, ok: res.ok, modelsAdded: res.modelsAdded, error: res.error });
        } catch (error) {
          results.push({ id: c.id, ok: false, modelsAdded: 0, error: error instanceof Error ? error.message : String(error) });
        }
      }
      out(results, () => {
        if (results.length === 0) {
          process.stdout.write('No enabled credentials to discover from.\n');
          return;
        }
        for (const r of results) {
          process.stdout.write(r.ok ? `${r.id}: +${r.modelsAdded} new model(s)\n` : `${r.id}: error (${r.error})\n`);
        }
      });
      return;
    }
    if (sub === 'add') {
      const credentialId = flagString(flags, 'credential');
      const provider = flagString(flags, 'provider') as ProviderKind | undefined;
      const modelId = flagString(flags, 'model');
      if (!credentialId || !provider || !modelId) {
        throw new Error('Usage: agentic model add --credential <id> --provider <kind> --model <modelId>');
      }
      const res = await apiRequest<{ model: DashboardSnapshot['models'][number] }>('/api/models', {
        method: 'POST',
        body: JSON.stringify({
          credentialId,
          provider,
          modelId,
          displayName: flagString(flags, 'name') || modelId,
          capabilities: parseCsvList(flagString(flags, 'caps')) as ModelCapability[],
          preferredRoles: parseCsvList(flagString(flags, 'roles')) as AgentRole[],
          contextWindow: flagString(flags, 'context') ? Number(flagString(flags, 'context')) : null,
          priority: flagString(flags, 'priority') ? Number(flagString(flags, 'priority')) : 10,
          fallbackModelId: flagString(flags, 'fallback') ?? null,
          enabled: !flagBool(flags, 'disabled'),
        }),
      });
      out(res.model, () => process.stdout.write(`Added model ${res.model.id} (${res.model.modelId})\n`));
      return;
    }
    const id = positionals[2];
    if (!id) throw new Error(`Model ID required for "model ${sub}".`);
    if (sub === 'enable' || sub === 'disable') {
      const res = await apiRequest<{ model: DashboardSnapshot['models'][number] }>(
        `/api/models/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ enabled: sub === 'enable' }) },
      );
      out(res.model, () => process.stdout.write(`${res.model.id} → ${res.model.enabled ? 'enabled' : 'disabled'}\n`));
      return;
    }
    if (sub === 'update') {
      const patch: Record<string, unknown> = {};
      if (flagString(flags, 'name')) patch.displayName = flagString(flags, 'name');
      if (flagString(flags, 'priority')) patch.priority = Number(flagString(flags, 'priority'));
      if (flagString(flags, 'caps') !== undefined) patch.capabilities = parseCsvList(flagString(flags, 'caps'));
      if (flagString(flags, 'roles') !== undefined) patch.preferredRoles = parseCsvList(flagString(flags, 'roles'));
      if (flagString(flags, 'context') !== undefined) patch.contextWindow = flagString(flags, 'context') === 'none' ? null : Number(flagString(flags, 'context'));
      if (flagString(flags, 'fallback') !== undefined) patch.fallbackModelId = flagString(flags, 'fallback') === 'none' ? null : flagString(flags, 'fallback');
      const res = await apiRequest<{ model: DashboardSnapshot['models'][number] }>(
        `/api/models/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify(patch) },
      );
      out(res.model, () => process.stdout.write(`Updated model ${res.model.id}\n`));
      return;
    }
    if (sub === 'delete') {
      await apiRequest(`/api/models/${encodeURIComponent(id)}`, { method: 'DELETE' });
      out({ deleted: id }, () => process.stdout.write(`Deleted model ${id}.\n`));
      return;
    }
    throw new Error(`Unknown model subcommand: ${sub}`);
  }

  // Spawn & Agents
  if (cmd === 'spawn' || ((cmd === 'agent' || cmd === 'agents') && sub === 'spawn')) {
    const role = (flagString(flags, 'role') || 'developer') as AgentRole;
    if (!ALL_AGENT_ROLES.some((r) => r.id === role)) {
      throw new Error(`Invalid role "${role}". Valid: ${ALL_AGENT_ROLES.map((r) => r.id).join(', ')}`);
    }
    const name = flagString(flags, 'name');
    if (!name) throw new Error('--name is required.');
    const modelArg = flagString(flags, 'model');
    let assignedModelId: string | null = null;
    if (modelArg) {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      const match = snap.models.find((m) => m.id === modelArg || m.modelId === modelArg);
      assignedModelId = match ? match.id : modelArg;
    }
    const status = (flagString(flags, 'status') || 'idle') as AgentStatus;
    if (!ALL_AGENT_STATUSES.some((s) => s.id === status)) {
      throw new Error(`Invalid status "${status}".`);
    }
    const res = await apiRequest<{ agent: DashboardSnapshot['agents'][number] }>('/api/agents', {
      method: 'POST',
      body: JSON.stringify({
        name,
        role,
        assignedModelId,
        status,
        initialAction: flagString(flags, 'action') || 'Awaiting objective assignment',
      }),
    });
    out(res.agent, () => process.stdout.write(`Spawned ${res.agent.id} (${res.agent.name} · ${res.agent.role})\n`));
    return;
  }

  if (cmd === 'agent' || cmd === 'agents') {
    if (!sub || sub === 'list') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      out(snap.agents, () => {
        if (snap.agents.length === 0) {
          process.stdout.write('No agents registered.\n');
          return;
        }
        for (const a of snap.agents) {
          process.stdout.write(`${a.id}  ${a.role}  ${a.status}${a.paused ? ' (paused)' : ''}  ${a.name}  — ${a.lastAction}\n`);
        }
      });
      return;
    }
    const id = positionals[2];
    if (!id) throw new Error(`Agent ID required for "agent ${sub}".`);
    if (sub === 'pause' || sub === 'resume') {
      const res = await apiRequest<{ agent: DashboardSnapshot['agents'][number] }>(
        `/api/agents/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ paused: sub === 'pause' }) },
      );
      out(res.agent, () => process.stdout.write(`${res.agent.id} → ${res.agent.paused ? 'paused' : 'resumed'}\n`));
      return;
    }
    if (sub === 'retire') {
      const res = await apiRequest<{ agent: DashboardSnapshot['agents'][number] }>(
        `/api/agents/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ status: 'retiring' }) },
      );
      out(res.agent, () => process.stdout.write(`${res.agent.id} → retiring\n`));
      return;
    }
    if (sub === 'update') {
      const patch: Record<string, unknown> = {};
      if (flagString(flags, 'name')) patch.name = flagString(flags, 'name');
      if (flagString(flags, 'role')) patch.role = flagString(flags, 'role');
      if (flagString(flags, 'status')) patch.status = flagString(flags, 'status');
      if (flagString(flags, 'action')) patch.lastAction = flagString(flags, 'action');
      if (flagString(flags, 'model') !== undefined) {
        const mArg = flagString(flags, 'model');
        if (mArg === 'none' || mArg === '') {
          patch.assignedModelId = null;
        } else {
          const snap = await apiRequest<DashboardSnapshot>('/api/state');
          const match = snap.models.find((m) => m.id === mArg || m.modelId === mArg);
          patch.assignedModelId = match ? match.id : mArg;
        }
      }
      const res = await apiRequest<{ agent: DashboardSnapshot['agents'][number] }>(
        `/api/agents/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify(patch) },
      );
      out(res.agent, () => process.stdout.write(`Updated ${res.agent.id} (${res.agent.status})\n`));
      return;
    }
    if (sub === 'delete') {
      await apiRequest(`/api/agents/${encodeURIComponent(id)}`, { method: 'DELETE' });
      out({ deleted: id }, () => process.stdout.write(`Deleted agent ${id}.\n`));
      return;
    }
    throw new Error(`Unknown agent subcommand: ${sub}`);
  }

  // Agent Log (everything agents did and said, timestamped)
  if (cmd === 'log' || cmd === 'logs') {
    if (sub === 'add') {
      const agentId = positionals[2];
      const kind = (flagString(flags, 'kind') || 'message') as AgentLogKind;
      const summary = flagString(flags, 'summary');
      if (!agentId || !summary) {
        throw new Error('Usage: agentic log add <agentId> --kind <kind> --summary "<text>" [--content "<text>"] [--task <id>]');
      }
      if (!ALL_AGENT_LOG_KINDS.some((k) => k.id === kind)) {
        throw new Error(`Invalid kind "${kind}". Valid: ${ALL_AGENT_LOG_KINDS.map((k) => k.id).join(', ')}`);
      }
      const res = await apiRequest<{ entry: AgentLogEntry }>(
        `/api/agents/${encodeURIComponent(agentId)}/logs`,
        {
          method: 'POST',
          body: JSON.stringify({
            kind,
            summary,
            content: flagString(flags, 'content') ?? null,
            taskId: flagString(flags, 'task') ?? null,
          }),
        },
      );
      out(res.entry, () => printAgentLogEntry(res.entry));
      return;
    }
    if (sub === 'clear') {
      const agentId = positionals[2];
      if (agentId) {
        await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/logs`, { method: 'DELETE' });
        out({ cleared: agentId }, () => process.stdout.write(`Cleared logs for ${agentId}.\n`));
      } else {
        await apiRequest('/api/agent-logs/clear', { method: 'POST' });
        out({ cleared: 'all' }, () => process.stdout.write('Cleared all agent logs.\n'));
      }
      return;
    }

    const agentId = sub;
    const kind = flagString(flags, 'kind') as AgentLogKind | undefined;
    const taskId = flagString(flags, 'task');
    const search = flagString(flags, 'search');
    const limit = flagString(flags, 'limit') ? Number(flagString(flags, 'limit')) : undefined;
    const order = flagBool(flags, 'asc') ? 'asc' : 'desc';

    const params = new URLSearchParams();
    if (agentId) params.set('agentId', agentId);
    if (kind) params.set('kind', kind);
    if (taskId) params.set('taskId', taskId);
    if (search) params.set('search', search);
    if (limit) params.set('limit', String(limit));
    params.set('order', order);

    const initial = await apiRequest<{ logs: AgentLogEntry[] }>(`/api/agent-logs?${params.toString()}`);
    if (flagBool(flags, 'follow')) {
      const seen = new Set<string>();
      for (const e of [...initial.logs].reverse()) {
        seen.add(e.id);
        if (jsonMode) process.stdout.write(`${JSON.stringify(e)}\n`);
        else printAgentLogEntry(e);
      }
      const sseRes = await fetch(`${baseUrl}/api/events`, {
        headers: {
          Accept: 'text/event-stream',
          ...(process.env.AGENTIC_API_TOKEN ? { Authorization: `Bearer ${process.env.AGENTIC_API_TOKEN}` } : {}),
        },
      });
      if (!sseRes.ok || !sseRes.body) {
        throw new Error(`Unable to stream events (HTTP ${sseRes.status})`);
      }
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of sseRes.body) {
        buffer += decoder.decode(chunk, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
          if (!dataLine) continue;
          try {
            const snap = JSON.parse(dataLine.slice(6)) as DashboardSnapshot;
            if (!Array.isArray(snap.agentLogs)) continue;
            const fresh = filterAgentLogs(snap.agentLogs, {
              agentId,
              kind: kind || '',
              taskId,
              search,
              order: 'asc',
            }).filter((e) => !seen.has(e.id));
            for (const entry of fresh) {
              seen.add(entry.id);
              if (jsonMode) process.stdout.write(`${JSON.stringify(entry)}\n`);
              else printAgentLogEntry(entry);
            }
          } catch {
            // ignore heartbeat/non-snapshot frames
          }
        }
      }
      return;
    }

    out(initial.logs, () => {
      if (initial.logs.length === 0) {
        process.stdout.write('No agent log entries matched.\n');
        return;
      }
      for (const e of initial.logs) printAgentLogEntry(e);
    });
    return;
  }

  // Objectives (terminal-only submission)
  if (cmd === 'objective' || cmd === 'objectives') {
    const title = positionals.slice(1).join(' ').trim();
    if (!title) throw new Error('Usage: agentic objective "<title>" [--desc "..."] [--model <id>] [--task "..." ...]');
    const manualTasks = flagList(flags, 'task').map((t) => ({ title: t }));
    const modelId = await selectDecompositionModel(flagString(flags, 'model'));
    if (!modelId && manualTasks.length === 0) {
      throw new Error('No enabled model is available for automatic task decomposition. Configure a model or supply one or more --task values.');
    }
    const res = await apiRequest<{
      objective: DashboardSnapshot['objectives'][number];
      tasks: DashboardSnapshot['tasks'];
      decompositionError: string | null;
    }>('/api/objectives', {
      method: 'POST',
      body: JSON.stringify({
        title,
        description: flagString(flags, 'desc') || '',
        decomposeWithModelId: modelId,
        manualTasks,
      }),
    });
    out(res, () => {
      process.stdout.write(`Created objective ${res.objective.id}: "${res.objective.title}" (${res.tasks.length} task(s))\n`);
      if (res.decompositionError) {
        process.stderr.write(`Decomposition notice: ${res.decompositionError}\n`);
      }
    });
    return;
  }

  if (cmd === 'clear') { process.stdout.write('\x1Bc'); return; }
  if (cmd === 'runtime' && sub === 'pause') {
    const result = await apiRequest<{ paused: number; interrupted: number }>('/api/runtime/pause', { method: 'POST' });
    out(result, () => process.stdout.write('Runtime paused: ' + result.paused + ' task(s) suspended; ' + result.interrupted + ' active execution(s) interrupted.\n')); return;
  }
  if (cmd === 'runtime' && sub === 'resume') {
    const result = await apiRequest<{ resumed: number }>('/api/runtime/resume', { method: 'POST' });
    out(result, () => process.stdout.write('Runtime resumed; ' + result.resumed + ' paused task(s) requeued.\n')); return;
  }
  if (cmd === 'runtime' && sub === 'reset') {
    const result = await apiRequest<{ cleared: number }>('/api/runtime/reset', { method: 'POST' });
    out(result, () => process.stdout.write('Cleared ' + result.cleared + ' runtime activity/log/message record(s). Tasks were not deleted.\n')); return;
  }
  // Tasks
  if (cmd === 'task' || cmd === 'tasks') {
    if (cmd === 'tasks' && sub === 'pause-all') { const result = await apiRequest('/api/tasks/pause-all', { method: 'POST' }); out(result, () => process.stdout.write('All tasks paused; active executions interrupted.\n')); return; }
    if (cmd === 'tasks' && sub === 'resume-all') { const result = await apiRequest('/api/tasks/resume-all', { method: 'POST' }); out(result, () => process.stdout.write('Paused tasks requeued and dispatch resumed.\n')); return; }
    if (cmd === 'tasks' && sub === 'delete-all') { const result = await apiRequest<{ deleted: number }>('/api/tasks', { method: 'DELETE' }); out(result, () => process.stdout.write('Permanently deleted ' + result.deleted + ' task record(s).\n')); return; }
    if (!sub || sub === 'list') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      const statusFilter = flagString(flags, 'status');
      const list = statusFilter ? snap.tasks.filter((t) => t.status === statusFilter) : snap.tasks;
      out(list, () => {
        if (list.length === 0) {
          process.stdout.write('No tasks found.\n');
          return;
        }
        for (const t of list) {
          process.stdout.write(`${t.id}  ${t.status}  ${t.assignedAgentId ?? 'unassigned'}  ${t.title}\n`);
        }
      });
      return;
    }
    if (sub === 'add') {
      const title = flagString(flags, 'title');
      if (!title) throw new Error('--title is required.');
      const res = await apiRequest<{ task: DashboardSnapshot['tasks'][number] }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description: flagString(flags, 'desc') || '',
          objectiveId: flagString(flags, 'objective') ?? null,
          requiredRole: (flagString(flags, 'role') as AgentRole | undefined) ?? null,
          assignedAgentId: flagString(flags, 'agent') ?? null,
          dependsOnTaskIds: flagList(flags, 'dep'),
          status: (flagString(flags, 'status') as TaskStatus | undefined) ?? 'queued',
        }),
      });
      out(res.task, () => process.stdout.write(`Queued task ${res.task.id}: "${res.task.title}"\n`));
      return;
    }
    const id = positionals[2];
    if (sub === 'pause' || sub === 'resume') {
      if (!id) throw new Error('Task ID required for task ' + sub + '.');
      const result = await apiRequest<{ message: string }>(`/api/tasks/${encodeURIComponent(id)}/${sub}`, { method: 'POST' });
      out(result, () => process.stdout.write(result.message + '\n')); return;
    }
    if (!id) throw new Error('Task ID required for task ' + sub + '.');
    if (sub === 'status') {
      const next = positionals[3] as TaskStatus | undefined;
      if (!next) throw new Error('Usage: agentic task status <id> <queued|in-progress|blocked|completed|failed>');
      const res = await apiRequest<{ task: DashboardSnapshot['tasks'][number] }>(
        `/api/tasks/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ status: next }) },
      );
      out(res.task, () => process.stdout.write(`${res.task.id} → ${res.task.status}\n`));
      return;
    }
    if (sub === 'assign') {
      const target = positionals[3];
      if (!target) throw new Error('Usage: agentic task assign <id> <agentId|none>');
      const res = await apiRequest<{ task: DashboardSnapshot['tasks'][number] }>(
        `/api/tasks/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ assignedAgentId: target === 'none' ? null : target }) },
      );
      out(res.task, () => process.stdout.write(`${res.task.id} → ${res.task.assignedAgentId ?? 'unassigned'}\n`));
      return;
    }
    if (sub === 'update') {
      const patch: Record<string, unknown> = {};
      if (flagString(flags, 'title')) patch.title = flagString(flags, 'title');
      if (flagString(flags, 'desc') !== undefined) patch.description = flagString(flags, 'desc');
      if (flagString(flags, 'status')) patch.status = flagString(flags, 'status');
      if (flagString(flags, 'agent') !== undefined) patch.assignedAgentId = flagString(flags, 'agent') === 'none' ? null : flagString(flags, 'agent');
      if (flagString(flags, 'role') !== undefined) patch.requiredRole = flagString(flags, 'role') === 'none' ? null : flagString(flags, 'role');
      if (flagString(flags, 'error') !== undefined) patch.lastError = flagString(flags, 'error') === 'none' ? null : flagString(flags, 'error');
      const res = await apiRequest<{ task: DashboardSnapshot['tasks'][number] }>(
        `/api/tasks/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify(patch) },
      );
      out(res.task, () => process.stdout.write(`Updated ${res.task.id} (${res.task.status})\n`));
      return;
    }
    if (sub === 'delete') {
      await apiRequest(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
      out({ deleted: id }, () => process.stdout.write(`Deleted task ${id}.\n`));
      return;
    }
    throw new Error(`Unknown task subcommand: ${sub}`);
  }

  // Usage
  if (cmd === 'usage') {
    const snap = await apiRequest<DashboardSnapshot>('/api/state');
    const by = flagString(flags, 'by') || 'provider';
    const totals = new Map<string, { tokens: number; cost: number; unpriced: number; req: number }>();
    for (const r of snap.usage) {
      const key =
        by === 'credential'
          ? r.credentialId
          : by === 'model'
            ? r.modelId
            : by === 'agent'
              ? r.agentId || 'system'
              : by === 'task'
                ? r.taskId || 'unscoped'
                : r.provider;
      const cur = totals.get(key) ?? { tokens: 0, cost: 0, unpriced: 0, req: 0 };
      cur.tokens += r.totalTokens;
      cur.req += 1;
      if (r.costUsd === null) cur.unpriced += 1;
      else cur.cost += r.costUsd;
      totals.set(key, cur);
    }
    const rows = Array.from(totals.entries()).map(([key, v]) => ({ key, ...v }));
    out(rows, () => {
      if (rows.length === 0) {
        process.stdout.write('No usage recorded yet.\n');
        return;
      }
      for (const r of rows) {
        process.stdout.write(
          `${r.key}  ${formatTokens(r.tokens)} tok  ${r.unpriced === r.req ? 'Unpriced' : formatUsd(r.cost)}  ${r.req} req\n`,
        );
      }
    });
    return;
  }

  // Pricing
  if (cmd === 'pricing') {
    if (!sub || sub === 'list') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      out(snap.pricing, () => {
        if (snap.pricing.length === 0) {
          process.stdout.write('No pricing tables configured.\n');
          return;
        }
        for (const p of snap.pricing) {
          process.stdout.write(`${p.provider}  ${p.modelId}  v${p.version}  in=$${p.inputPerMillionUsd}/M  out=$${p.outputPerMillionUsd}/M  (${p.sourceNote})\n`);
        }
      });
      return;
    }
    if (sub === 'set') {
      const provider = flagString(flags, 'provider') as ProviderKind | undefined;
      const modelId = flagString(flags, 'model');
      const input = flagString(flags, 'input');
      const output = flagString(flags, 'output');
      const sourceNote = flagString(flags, 'source');
      if (!provider || !modelId || input === undefined || output === undefined || !sourceNote) {
        throw new Error('Usage: agentic pricing set --provider <kind> --model <id> --input <n> --output <n> [--cached <n>] --source "<note>"');
      }
      const res = await apiRequest<{ pricing: DashboardSnapshot['pricing'][number] }>('/api/pricing', {
        method: 'POST',
        body: JSON.stringify({
          provider,
          modelId,
          inputPerMillionUsd: Number(input),
          outputPerMillionUsd: Number(output),
          cachedInputPerMillionUsd: flagString(flags, 'cached') !== undefined ? Number(flagString(flags, 'cached')) : null,
          sourceNote,
        }),
      });
      out(res.pricing, () => process.stdout.write(`Saved pricing v${res.pricing.version} for ${res.pricing.modelId}.\n`));
      return;
    }
    throw new Error('Usage: agentic pricing <list|set>');
  }

  // Spending limits
  if (cmd === 'limits' && sub === 'set') {
    const patch: Record<string, unknown> = {};
    const dUsd = flagString(flags, 'daily-usd');
    const mUsd = flagString(flags, 'monthly-usd');
    const dTok = flagString(flags, 'daily-tokens');
    const alertPct = flagString(flags, 'alert-pct');
    if (dUsd !== undefined) patch.dailyUsd = dUsd === 'none' || dUsd === 'null' ? null : Number(dUsd);
    if (mUsd !== undefined) patch.monthlyUsd = mUsd === 'none' || mUsd === 'null' ? null : Number(mUsd);
    if (dTok !== undefined) patch.dailyTokens = dTok === 'none' || dTok === 'null' ? null : Number(dTok);
    if (alertPct !== undefined) patch.alertThresholdPercent = Number(alertPct);
    const res = await apiRequest<{ settings: DashboardSnapshot['settings'] }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ spendingLimits: patch }),
    });
    out(res.settings.spendingLimits, () =>
      process.stdout.write(`Updated spending limits: ${JSON.stringify(res.settings.spendingLimits)}\n`),
    );
    return;
  }

  // Activity
  if (cmd === 'activity') {
    if (sub === 'clear') {
      await apiRequest('/api/activity/clear', { method: 'POST' });
      out({ cleared: true }, () => process.stdout.write('Cleared operational activity log.\n'));
      return;
    }
    const snap = await apiRequest<DashboardSnapshot>('/api/state');
    const filtered = filterActivityEvents(snap.activity, {
      type: (flagString(flags, 'type') as DashboardSnapshot['activity'][number]['type'] | '') || '',
      provider: (flagString(flags, 'provider') as ProviderKind | '') || '',
      agentId: flagString(flags, 'agent'),
      modelId: flagString(flags, 'model'),
      taskId: flagString(flags, 'task'),
      search: flagString(flags, 'search'),
    });
    const limit = flagString(flags, 'limit') ? Number(flagString(flags, 'limit')) : 50;
    const sliced = filtered.slice(0, limit);
    out(sliced, () => {
      if (sliced.length === 0) {
        process.stdout.write('No matching activity events.\n');
        return;
      }
      for (const e of sliced) {
        process.stdout.write(`[${formatTs(e.timestamp)}] [${e.severity}] ${e.type}  ${e.summary}\n`);
      }
    });
    return;
  }

  // Safety policy & permissions
  if (cmd === 'safety') {
    if (!sub || sub === 'get') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      const p = snap.settings.projectPermissions;
      out(p, () => {
        process.stdout.write(`Approval mode:      ${p.approvalMode}\n`);
        process.stdout.write(`Destructive w/o ask:${p.allowDestructiveWithoutApproval}\n`);
        process.stdout.write(`File reads:         ${p.allowFileReads}\n`);
        process.stdout.write(`File writes:        ${p.allowFileWrites}\n`);
        process.stdout.write(`Command execution:  ${p.allowCommandExecution}\n`);
        process.stdout.write(`Dependency install: ${p.allowDependencyInstall}\n`);
        process.stdout.write(`Git operations:     ${p.allowGitOperations}\n`);
      });
      return;
    }
    if (sub === 'mode') {
      const mode = positionals[2];
      if (mode !== 'always' && mode !== 'destructive-only' && mode !== 'autonomous') {
        throw new Error('Usage: agentic safety mode <always|destructive-only|autonomous>');
      }
      const res = await apiRequest<{ settings: DashboardSnapshot['settings'] }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ projectPermissions: { approvalMode: mode } }),
      });
      out(res.settings.projectPermissions, () =>
        process.stdout.write(`Approval mode → ${res.settings.projectPermissions.approvalMode}\n`),
      );
      return;
    }
    if (sub === 'set') {
      const key = positionals[2];
      const raw = positionals[3];
      if (!key || (raw !== 'true' && raw !== 'false')) {
        throw new Error(
          'Usage: agentic safety set <file-reads|file-writes|commands|deps|git|destructive> <true|false>',
        );
      }
      const val = raw === 'true';
      const keyMap: Record<string, string> = {
        'file-reads': 'allowFileReads',
        'file-writes': 'allowFileWrites',
        commands: 'allowCommandExecution',
        deps: 'allowDependencyInstall',
        git: 'allowGitOperations',
        destructive: 'allowDestructiveWithoutApproval',
      };
      const field = keyMap[key];
      if (!field) {
        throw new Error(`Unknown safety flag "${key}".`);
      }
      const res = await apiRequest<{ settings: DashboardSnapshot['settings'] }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({ projectPermissions: { [field]: val } }),
      });
      out(res.settings.projectPermissions, () =>
        process.stdout.write(`Updated ${field}=${val} (mode: ${res.settings.projectPermissions.approvalMode})\n`),
      );
      return;
    }
    throw new Error('Usage: agentic safety <get|mode|set>');
  }

  // Pending approvals
  if (cmd === 'approvals' || cmd === 'approval') {
    if (!sub || sub === 'list') {
      const res = await apiRequest<{ approvals: DashboardSnapshot['pendingApprovals'] }>('/api/approvals');
      const onlyPending = flagBool(flags, 'pending');
      const list = onlyPending ? res.approvals.filter((a) => a.status === 'pending') : res.approvals;
      out(list, () => {
        if (list.length === 0) {
          process.stdout.write('No approval requests.\n');
          return;
        }
        for (const a of list) {
          process.stdout.write(
            `${a.id}  ${a.status}  ${a.destructive ? 'destructive' : 'read-only  '}  ${a.agentName}  ${a.summary}\n`,
          );
        }
      });
      return;
    }
    const id = positionals[2];
    if (!id) throw new Error(`Approval ID required for "approvals ${sub}".`);
    if (sub === 'approve') {
      const res = await apiRequest<{ approved: string }>(`/api/approvals/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
      });
      out(res, () => process.stdout.write(`Approved ${res.approved}.\n`));
      return;
    }
    if (sub === 'deny') {
      const res = await apiRequest<{ denied: string }>(`/api/approvals/${encodeURIComponent(id)}/deny`, {
        method: 'POST',
      });
      out(res, () => process.stdout.write(`Denied ${res.denied}.\n`));
      return;
    }
    throw new Error('Usage: agentic approvals <list|approve|deny>');
  }

  // Settings
  if (cmd === 'settings') {
    if (!sub || sub === 'get') {
      const snap = await apiRequest<DashboardSnapshot>('/api/state');
      const key = positionals[2];
      if (!key) {
        process.stdout.write(`${JSON.stringify(snap.settings, null, 2)}\n`);
        return;
      }
      const parts = key.split('.').filter(Boolean);
      let cursor: unknown = snap.settings;
      for (const part of parts) {
        if (part === '__proto__' || part === 'constructor' || part === 'prototype') {
          throw new Error(`Disallowed setting key segment "${part}".`);
        }
        if (cursor === null || typeof cursor !== 'object' || !(part in (cursor as Record<string, unknown>))) {
          throw new Error(`Setting "${key}" not found.`);
        }
        cursor = (cursor as Record<string, unknown>)[part];
      }
      out(cursor, () =>
        process.stdout.write(`${typeof cursor === 'object' && cursor !== null ? JSON.stringify(cursor, null, 2) : String(cursor)}\n`),
      );
      return;
    }
    if (sub === 'set') {
      let patch: Record<string, unknown> = {};
      const rawJson = flagString(flags, 'json');
      if (rawJson) {
        const parsed = JSON.parse(rawJson) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('--json value must be a JSON object.');
        }
        patch = parsed as Record<string, unknown>;
      } else {
        const key = positionals[2];
        const val = positionals[3];
        if (!key || val === undefined) {
          throw new Error('Usage: agentic settings set <dot.path> <value> OR --json \'{...}\'');
        }
        setNestedValue(patch, key, parseScalar(val));
      }
      const res = await apiRequest<{ settings: DashboardSnapshot['settings'] }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      out(res.settings, () => process.stdout.write('Settings updated.\n'));
      return;
    }
    throw new Error('Usage: agentic settings <get|set>');
  }

  throw new Error(`Unknown command "${cmd}". Run "agentic help" for usage.`);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
