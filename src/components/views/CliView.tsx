import React, { useMemo, useState } from 'react';
import { Search, Terminal } from 'lucide-react';
import { CliSnippet, EmptyState, inputClass, SectionHeading, Select } from '../ui/Primitives';

type CommandStatus = 'Implemented' | 'Planned';

interface CliCommandDoc {
  id: string;
  category: string;
  command: string;
  summary: string;
  flags: string;
  example: string;
  status: CommandStatus;
}

const CLI_COMMANDS: CliCommandDoc[] = [
  // Conversation and orchestration
  { id: 'chat', category: 'Conversation & orchestration', command: 'agentic chat', summary: 'Start or resume a continuous conversational session. Send follow-up messages, ask questions, give instructions, and let Agentic keep working without requiring a new session for each turn.', flags: '[--session <session-id>] [--project <project-id>] [--model <model-id>]', example: 'agentic chat --project <project-id>', status: 'Planned' },
  { id: 'chat-resume', category: 'Conversation & orchestration', command: 'agentic chat resume <session-id>', summary: 'Reopen a saved conversation with its context, active work, parked questions, and completed results.', flags: '[--follow]', example: 'agentic chat resume <session-id> --follow', status: 'Planned' },
  { id: 'ask', category: 'Conversation & orchestration', command: 'agentic ask "<question>"', summary: 'Ask a question in a non-interactive turn while preserving the option to continue other work. If the answer needs longer research or execution, Agentic can park it and return the result when ready.', flags: '[--session <session-id>] [--model <model-id>] [--background]', example: 'agentic ask "Compare these two API designs" --background', status: 'Planned' },
  { id: 'work-list', category: 'Conversation & orchestration', command: 'agentic work list', summary: 'List autonomous objectives and their queued, running, blocked, completed, or failed tasks.', flags: '[--status <task-status>]', example: 'agentic work list --status queued', status: 'Implemented' },
  { id: 'work-resume', category: 'Conversation & orchestration', command: 'agentic work resume <work-id>', summary: 'Requeue blocked or failed tasks belonging to an objective or a specific task ID.', flags: '<objective-or-task-id>', example: 'agentic work resume <objective-or-task-id>', status: 'Implemented' },
  { id: 'work-cancel', category: 'Conversation & orchestration', command: 'agentic work cancel <work-id>', summary: 'Cancel a queued or running work item without closing the surrounding conversation.', flags: '[--reason <reason>]', example: 'agentic work cancel <work-id> --reason "No longer needed"', status: 'Planned' },
  { id: 'work-follow', category: 'Conversation & orchestration', command: 'agentic work follow <work-id>', summary: 'Follow task status changes until the selected objective or task reaches a stopped state.', flags: '<objective-or-task-id> [--timeout <seconds>]', example: 'agentic work follow <objective-or-task-id>', status: 'Implemented' },

  // Research and project resources
  { id: 'web-search', category: 'Research & resources', command: 'agentic web search "<query>"', summary: 'Search the web for documentation, technical references, examples, datasets, and other sources relevant to the active project. Return source links and concise findings.', flags: '[--project <project-id>] [--depth <quick|standard|deep>] [--background]', example: 'agentic web search "official framework migration guide" --depth deep', status: 'Planned' },
  { id: 'web-open', category: 'Research & resources', command: 'agentic web open <url>', summary: 'Open and inspect a web page, extract relevant content, and make the findings available to the current conversation or project task.', flags: '[--project <project-id>] [--extract <main|links|metadata>]', example: 'agentic web open <documentation-url> --extract main', status: 'Planned' },
  { id: 'web-download', category: 'Research & resources', command: 'agentic web download <url>', summary: 'Download an accessible file from a URL into a selected project resource directory, subject to file-type, size, destination, and safety checks.', flags: '--to <project-relative-path> [--max-size <bytes>] [--sha256 <expected-hash>]', example: 'agentic web download <file-url> --to <project-relative-path>', status: 'Planned' },
  { id: 'resource-list', category: 'Research & resources', command: 'agentic resource list', summary: 'List files and references acquired through web research for the selected project, including source URLs and download status.', flags: '[--project <project-id>] [--kind <kind>]', example: 'agentic resource list', status: 'Planned' },

  // Project workspace
  { id: 'project-list', category: 'Project workspace', command: 'agentic project list', summary: 'List registered project workspaces and show their paths and current selection.', flags: '[--json]', example: 'agentic project list', status: 'Planned' },
  { id: 'project-open', category: 'Project workspace', command: 'agentic project open <project-path>', summary: 'Open a local folder as the active project workspace.', flags: '[--name <project-name>]', example: 'agentic project open <project-path>', status: 'Planned' },
  { id: 'project-info', category: 'Project workspace', command: 'agentic project info', summary: 'Show the selected project path, detected stack, repository state, and workspace configuration.', flags: '[--project <project-id>]', example: 'agentic project info', status: 'Implemented' },
  { id: 'project-scan', category: 'Project workspace', command: 'agentic project scan', summary: 'Inspect project structure, languages, frameworks, scripts, dependencies, and likely entry points.', flags: '[--project <project-id>] [--deep]', example: 'agentic project scan --deep', status: 'Planned' },
  { id: 'project-init', category: 'Project workspace', command: 'agentic project init', summary: 'Create Agentic workspace configuration and project guidance files in the selected project.', flags: '[--template <template-name>]', example: 'agentic project init --template <template-name>', status: 'Planned' },
  { id: 'project-switch', category: 'Project workspace', command: 'agentic project switch <project-id>', summary: 'Switch the active workspace without losing other project registrations or conversation history.', flags: '', example: 'agentic project switch <project-id>', status: 'Planned' },

  // Files and code execution
  { id: 'files-list', category: 'Files & development', command: 'agentic project files list [path]', summary: 'List files and directories inside the permitted project workspace.', flags: '[--recursive] [--pattern <glob>]', example: 'agentic project files list <path>', status: 'Implemented' },
  { id: 'files-read', category: 'Files & development', command: 'agentic project files read <path>', summary: 'Read a project file and return its contents within configured safety and size limits.', flags: '[--start <line>] [--end <line>]', example: 'agentic project files read <path>', status: 'Implemented' },
  { id: 'files-write', category: 'Files & development', command: 'agentic project files write <path>', summary: 'Create or update a project file through the guarded workspace executor.', flags: '--content <text> [--overwrite]', example: 'agentic project files write <path> --content "<file-content>"', status: 'Implemented' },
  { id: 'files-search', category: 'Files & development', command: 'agentic files search "<query>"', summary: 'Search project files for text, symbols, or patterns and return matching locations.', flags: '[--path <directory>] [--glob <pattern>]', example: 'agentic files search "function createTask" --glob "*.ts"', status: 'Planned' },
  { id: 'files-diff', category: 'Files & development', command: 'agentic files diff', summary: 'Show the current project changes, including modified, added, and deleted files.', flags: '[--staged] [--file <file-path>]', example: 'agentic files diff', status: 'Planned' },
  { id: 'run', category: 'Files & development', command: 'agentic run "<instruction>"', summary: 'Create an autonomous objective, decompose it into tasks, and follow execution until tasks complete, fail, or become blocked. Use background mode to return immediately.', flags: '[--model <model-id>] [--task <title> ...] [--background] [--timeout <seconds>]', example: 'agentic run "Fix the failing authentication tests"', status: 'Implemented' },
  { id: 'build', category: 'Files & development', command: 'agentic build', summary: 'Run the project build workflow and report command output and errors.', flags: '[--project <project-id>] [--watch]', example: 'agentic build', status: 'Planned' },
  { id: 'test', category: 'Files & development', command: 'agentic test', summary: 'Run project tests and report failures with relevant context.', flags: '[--project <project-id>] [--watch] [--filter <pattern>]', example: 'agentic test --filter <test-pattern>', status: 'Planned' },
  { id: 'lint', category: 'Files & development', command: 'agentic lint', summary: 'Run configured lint checks and summarize actionable findings.', flags: '[--project <project-id>] [--fix]', example: 'agentic lint', status: 'Planned' },
  { id: 'review', category: 'Files & development', command: 'agentic review', summary: 'Review project changes for correctness, security, maintainability, and likely regressions.', flags: '[--base <git-ref>] [--file <file-path>]', example: 'agentic review --base <git-ref>', status: 'Planned' },
  { id: 'debug', category: 'Files & development', command: 'agentic debug "<problem>"', summary: 'Investigate an error or unexpected behavior, gather relevant evidence, and propose or execute a guarded fix.', flags: '[--background] [--project <project-id>]', example: 'agentic debug "Investigate the startup failure" --background', status: 'Planned' },

  // Multimodal
  { id: 'media-inspect', category: 'Multimodal perception', command: 'agentic media inspect <file-path>', summary: 'Inspect supported image, audio, or video input and return model-generated observations with media metadata.', flags: '[--type <image|audio|video>] [--model <model-id>]', example: 'agentic media inspect <media-file-path>', status: 'Planned' },
  { id: 'media-image', category: 'Multimodal perception', command: 'agentic media image <image-path> "<question>"', summary: 'Ask a vision-capable model to inspect an image and answer a question about its contents.', flags: '[--model <model-id>]', example: 'agentic media image <image-path> "Describe the layout"', status: 'Planned' },
  { id: 'media-video', category: 'Multimodal perception', command: 'agentic media video <video-path> "<question>"', summary: 'Analyze a video using extracted frames, timestamps, and available audio context.', flags: '[--from <time>] [--to <time>] [--model <model-id>]', example: 'agentic media video <video-path> "Summarize the sequence"', status: 'Planned' },
  { id: 'media-audio', category: 'Multimodal perception', command: 'agentic media audio <audio-path> "<instruction>"', summary: 'Process audio with a compatible model for transcription, description, or sound understanding.', flags: '[--model <model-id>]', example: 'agentic media audio <audio-path> "Transcribe the speech"', status: 'Planned' },

  // Skills
  { id: 'skills-list', category: 'Skills', command: 'agentic skills list', summary: 'List installed Agent Skills, their descriptions, and source locations.', flags: '[--source <source-name>] [--json]', example: 'agentic skills list', status: 'Implemented' },
  { id: 'skills-search', category: 'Skills', command: 'agentic skills search "<query>"', summary: 'Search installed Agent Skills by name and description.', flags: '', example: 'agentic skills search "browser automation"', status: 'Implemented' },
  { id: 'skills-read', category: 'Skills', command: 'agentic skills read <skill-name>', summary: 'Read a skill\'s instructions and list its available files without executing scripts.', flags: '', example: 'agentic skills read <skill-name>', status: 'Implemented' },
  { id: 'skills-resource', category: 'Skills', command: 'agentic skills resource <skill-name> <path>', summary: 'Read a bounded reference or resource file inside an installed skill.', flags: '', example: 'agentic skills resource <skill-name> references/guide.md', status: 'Implemented' },
  { id: 'skills-install', category: 'Skills', command: 'agentic skills install <skill-source>', summary: 'Install skills from an allowlisted public GitHub repository after dependency-install permission checks.', flags: '[--path <repository-subdirectory>]', example: 'agentic skills install https://github.com/<owner>/<repository>', status: 'Implemented' },
  { id: 'skills-deps', category: 'Skills', command: 'agentic skills dependencies <skill-name>', summary: 'Inspect dependency manifest locations and, when permitted, install declared skill dependencies.', flags: '[--install]', example: 'agentic skills dependencies <skill-name> --install', status: 'Implemented' },
  { id: 'skills-run', category: 'Skills', command: 'agentic skills run <skill-name> <script-name>', summary: 'Run a skill-provided script through the command-execution permission gate.', flags: '[--arg <value> ...]', example: 'agentic skills run <skill-name> scripts/<script-name>', status: 'Implemented' },

  // Runtime and diagnostics
  { id: 'runtime-info', category: 'Runtime & diagnostics', command: 'agentic runtime info', summary: 'Show runtime configuration, active sessions, scheduler state, and execution capacity.', flags: '[--json]', example: 'agentic runtime info', status: 'Implemented' },
  { id: 'runtime-health', category: 'Runtime & diagnostics', command: 'agentic runtime health', summary: 'Check runtime and provider health, including unavailable or degraded components.', flags: '[--deep]', example: 'agentic runtime health', status: 'Implemented' },
  { id: 'runtime-restart', category: 'Runtime & diagnostics', command: 'agentic runtime restart', summary: 'Restart the local Agentic runtime after confirming that active work is safely handled.', flags: '[--force]', example: 'agentic runtime restart', status: 'Planned' },
  { id: 'doctor', category: 'Runtime & diagnostics', command: 'agentic doctor', summary: 'Run environment diagnostics for Node.js, project configuration, model credentials, media tooling, permissions, and connectivity.', flags: '[--fix] [--json]', example: 'agentic doctor', status: 'Planned' },
  { id: 'diagnostics', category: 'Runtime & diagnostics', command: 'agentic diagnostics', summary: 'Collect a diagnostic report for troubleshooting without exposing secret values.', flags: '[--output <file-path>] [--redact]', example: 'agentic diagnostics --redact', status: 'Planned' },

  // Providers, models, agents
  { id: 'status', category: 'Providers, models & agents', command: 'agentic status', summary: 'Show runtime health, agent and task counts, token usage, connected providers, and local vault status. Alias: overview.', flags: '[--json] [--url <url>]', example: 'agentic status', status: 'Implemented' },
  { id: 'health', category: 'Providers, models & agents', command: 'agentic health', summary: 'Check whether the local Agentic server is reachable and return its runtime timestamp.', flags: '[--json] [--url <url>]', example: 'agentic health', status: 'Implemented' },
  { id: 'cred-list', category: 'Providers, models & agents', command: 'agentic cred list', summary: 'List provider credentials with masked keys, status, priority, and provider type.', flags: '[--json]', example: 'agentic cred list', status: 'Implemented' },
  { id: 'cred-add', category: 'Providers, models & agents', command: 'agentic cred add', summary: 'Add a provider secret to the local vault. Use a readable secret name and supply the key through an environment variable or stdin rather than putting it in shell history.', flags: '--provider <provider-slug> --name <secret-name> [--key-env <environment-variable>] [--key-stdin] [--base-url <url>] [--priority <number>]', example: 'agentic cred add --provider <provider-slug> --name <secret-name> --key-env <environment-variable>', status: 'Implemented' },
  { id: 'cred-update', category: 'Providers, models & agents', command: 'agentic cred update <credential-id>', summary: 'Change a credential name, priority, base URL, or rotate its secret.', flags: '[--name <secret-name>] [--priority <number>] [--base-url <url>] [--key-env <environment-variable> | --key-stdin]', example: 'agentic cred update <credential-id> --name <secret-name>', status: 'Implemented' },
  { id: 'cred-verify', category: 'Providers, models & agents', command: 'agentic cred verify <credential-id>', summary: 'Verify provider connectivity and discover available models.', flags: '[--json]', example: 'agentic cred verify <credential-id>', status: 'Implemented' },
  { id: 'model-list', category: 'Providers, models & agents', command: 'agentic model list', summary: 'List registered models, provider, display name, and enabled state.', flags: '[--json]', example: 'agentic model list', status: 'Implemented' },
  { id: 'model-discover', category: 'Providers, models & agents', command: 'agentic model discover', summary: 'Recheck enabled credentials and discover newly available models.', flags: '[--json]', example: 'agentic model discover', status: 'Implemented' },
  { id: 'model-add', category: 'Providers, models & agents', command: 'agentic model add', summary: 'Register a model ID against a credential with capabilities, roles, context size, priority, and fallback.', flags: '--credential <credential-id> --provider <provider-slug> --model <model-id> [--caps <capability-slugs>] [--roles <role-slugs>]', example: 'agentic model add --credential <credential-id> --provider <provider-slug> --model <model-id>', status: 'Implemented' },
  { id: 'agent-spawn', category: 'Providers, models & agents', command: 'agentic spawn', summary: 'Create an agent with a name, role, and optional model assignment.', flags: '--name <agent-name> --role <role-slug> [--model <model-id>]', example: 'agentic spawn --name <agent-name> --role <role-slug>', status: 'Implemented' },
  { id: 'agent-list', category: 'Providers, models & agents', command: 'agentic agent list', summary: 'List agents, roles, status, pause state, and latest action.', flags: '[--json]', example: 'agentic agent list', status: 'Implemented' },

  // Tasks, approvals and logs
  { id: 'objective', category: 'Tasks, approvals & logs', command: 'agentic objective "<objective-title>"', summary: 'Create an objective and optionally decompose it into tasks using a selected model or manually supplied task descriptions.', flags: '[--desc <description>] [--model <model-id>] [--task <task-title> ...]', example: 'agentic objective "<objective-title>" --task "<task-title>"', status: 'Implemented' },
  { id: 'task-list', category: 'Tasks, approvals & logs', command: 'agentic task list', summary: 'List queued, running, blocked, completed, and failed tasks.', flags: '[--status <task-status>]', example: 'agentic task list --status queued', status: 'Implemented' },
  { id: 'task-add', category: 'Tasks, approvals & logs', command: 'agentic task add', summary: 'Create a task with optional objective, role, agent, and dependencies.', flags: '--title <task-title> [--desc <description>] [--objective <objective-id>] [--role <role-slug>] [--agent <agent-id>] [--dep <task-id> ...]', example: 'agentic task add --title "<task-title>" --role <role-slug>', status: 'Implemented' },
  { id: 'approvals', category: 'Tasks, approvals & logs', command: 'agentic approvals list', summary: 'List pending or resolved action approvals. Approve or deny an action by its approval ID.', flags: '[--pending] · approve <approval-id> · deny <approval-id>', example: 'agentic approvals list --pending', status: 'Implemented' },
  { id: 'logs', category: 'Tasks, approvals & logs', command: 'agentic log', summary: 'Inspect agent messages, thoughts, tool calls, outputs, and errors; optionally follow live log events.', flags: '[<agent-id>] [--kind <log-kind>] [--task <task-id>] [--search <query>] [--follow]', example: 'agentic log --follow', status: 'Implemented' },

  // Governance and observability
  { id: 'safety', category: 'Governance & observability', command: 'agentic safety get', summary: 'Show approval mode and the current file, command, dependency, Git, and destructive-action permissions.', flags: '', example: 'agentic safety get', status: 'Implemented' },
  { id: 'safety-mode', category: 'Governance & observability', command: 'agentic safety mode <approval-mode>', summary: 'Set the approval policy: always, destructive-only, or autonomous.', flags: '<always|destructive-only|autonomous>', example: 'agentic safety mode <approval-mode>', status: 'Implemented' },
  { id: 'usage', category: 'Governance & observability', command: 'agentic usage', summary: 'Aggregate tokens, request counts, and recorded cost by provider, credential, model, agent, or task.', flags: '[--by <provider|credential|model|agent|task>]', example: 'agentic usage --by <grouping>', status: 'Implemented' },
  { id: 'pricing', category: 'Governance & observability', command: 'agentic pricing list', summary: 'View configured model pricing. Use pricing set to add a versioned input/output pricing record.', flags: 'set --provider <provider-slug> --model <model-id> --input <usd> --output <usd> --source <source-note>', example: 'agentic pricing list', status: 'Implemented' },
  { id: 'limits', category: 'Governance & observability', command: 'agentic limits set', summary: 'Set daily or monthly USD limits, daily token limits, and alert thresholds.', flags: '[--daily-usd <amount|none>] [--monthly-usd <amount|none>] [--daily-tokens <number|none>] [--alert-pct <percent>]', example: 'agentic limits set --daily-usd <amount> --alert-pct <percent>', status: 'Implemented' },
  { id: 'activity', category: 'Governance & observability', command: 'agentic activity', summary: 'Filter operational events by type, provider, agent, model, task, or search phrase.', flags: '[--type <event-type>] [--provider <provider-slug>] [--agent <agent-id>] [--model <model-id>] [--task <task-id>] [--search <query>]', example: 'agentic activity --limit <number>', status: 'Implemented' },
  { id: 'settings', category: 'Governance & observability', command: 'agentic settings get [setting.path]', summary: 'Read all runtime settings or inspect one dot-delimited setting. Use settings set to update a value.', flags: 'set <setting.path> <value> | set --json <json-object>', example: 'agentic settings get <setting.path>', status: 'Implemented' },

  // Backup and export
  { id: 'export', category: 'Backup & export', command: 'agentic export <logs|usage|activity|report>', summary: 'Export selected operational data or a consolidated report to a local file in a supported format.', flags: '--output <file-path> [--format <json|csv|markdown>] [--from <date>] [--to <date>]', example: 'agentic export report --output <report-file-path> --format markdown', status: 'Planned' },
  { id: 'backup', category: 'Backup & export', command: 'agentic backup', summary: 'Create a local backup of Agentic configuration and supported application data, excluding plaintext secrets.', flags: '--output <backup-file-path>', example: 'agentic backup --output <backup-file-path>', status: 'Planned' },
  { id: 'restore', category: 'Backup & export', command: 'agentic restore <backup-file-path>', summary: 'Restore supported Agentic data from a validated backup, with a preview before changes are applied.', flags: '[--dry-run] [--include-settings] [--include-history]', example: 'agentic restore <backup-file-path> --dry-run', status: 'Planned' },
];

const CATEGORIES = ['All categories', ...Array.from(new Set(CLI_COMMANDS.map((item) => item.category)))];

export const CliView: React.FC = () => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('All categories');
  const [status, setStatus] = useState<string>('All statuses');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return CLI_COMMANDS.filter((item) => {
      if (category !== 'All categories' && item.category !== category) return false;
      if (status !== 'All statuses' && item.status !== status) return false;
      if (!q) return true;
      return `${item.command} ${item.summary} ${item.flags} ${item.category} ${item.example}`.toLowerCase().includes(q);
    });
  }, [search, category, status]);

  const implementedCount = CLI_COMMANDS.filter((item) => item.status === 'Implemented').length;
  const plannedCount = CLI_COMMANDS.length - implementedCount;

  return (
    <div className="space-y-6">
      <SectionHeading
        title="CLI command reference"
        description="The target command-line interface for the finished Agentic Systems. It covers continuous conversation, autonomous project resumption, deferred work, web research and downloads, project development, multimodal perception, skills, runtime operations, and administration. Commands marked Planned are part of the target interface and are not yet implemented."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <CliSnippet label="Run a command" command="agentic <command>" />
        <CliSnippet label="Local development" command="npm run agentic -- <command>" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="px-4 py-3 bg-panel border border-border-subtle rounded-lg">
          <div className="text-xs text-ink-muted">Total documented commands</div>
          <div className="text-xl font-semibold text-ink-primary tabular-nums">{CLI_COMMANDS.length}</div>
        </div>
        <div className="px-4 py-3 bg-panel border border-border-subtle rounded-lg">
          <div className="text-xs text-ink-muted">Implemented in current CLI</div>
          <div className="text-xl font-semibold text-ink-primary tabular-nums">{implementedCount}</div>
        </div>
        <div className="px-4 py-3 bg-panel border border-border-subtle rounded-lg">
          <div className="text-xs text-ink-muted">Planned for finished CLI</div>
          <div className="text-xl font-semibold text-ink-primary tabular-nums">{plannedCount}</div>
        </div>
      </div>

      <div className="px-4 py-3 bg-panel border border-border-subtle rounded-lg text-xs text-ink-secondary leading-relaxed">
        <div className="flex items-center gap-2 text-ink-primary font-medium mb-2">
          <Terminal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Command conventions</span>
        </div>
        <p>Placeholders use descriptive kebab-case slugs such as <code className="text-ink-primary">&lt;secret-name&gt;</code>, <code className="text-ink-primary">&lt;model-id&gt;</code>, and <code className="text-ink-primary">&lt;project-path&gt;</code>. Replace the complete placeholder, including angle brackets, with your value. Copy buttons copy the command template shown.</p>
        <p className="mt-2">Global options: <code className="text-ink-primary">--url &lt;url&gt;</code> selects the local server URL; <code className="text-ink-primary">--json</code> requests structured output; <code className="text-ink-primary">--help</code> prints command help. The default local server port is 7331.</p>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            aria-label="Search CLI commands"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search commands, functions, or flags..."
            className={`${inputClass} pl-8`}
          />
        </div>
        <div className="w-full sm:w-64 shrink-0">
          <Select ariaLabel="Filter CLI commands by category" value={category} onChange={setCategory} options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
        </div>
        <div className="w-full sm:w-44 shrink-0">
          <Select ariaLabel="Filter CLI commands by implementation status" value={status} onChange={setStatus} options={[{ value: 'All statuses', label: 'All statuses' }, { value: 'Implemented', label: 'Implemented' }, { value: 'Planned', label: 'Planned' }]} />
        </div>
      </div>

      <div className="text-xs font-mono tabular-nums text-ink-muted">{filtered.length} / {CLI_COMMANDS.length} commands shown</div>

      {filtered.length === 0 ? (
        <EmptyState title="No matching CLI commands" description="Try a different search term or clear the category and status filters." />
      ) : (
        <div className="bg-panel border border-border-subtle rounded-lg divide-y divide-border-subtle">
          {filtered.map((item) => (
            <div key={item.id} className="p-4 sm:p-5 space-y-2.5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
                <code className="font-mono text-sm font-medium text-ink-primary break-all">{item.command}</code>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] text-ink-secondary">{item.category}</span>
                  <span className={`text-[10px] font-medium px-2 py-1 rounded border ${item.status === 'Implemented' ? 'text-ink-secondary border-border-subtle' : 'text-ink-muted border-border-subtle'}`}>{item.status}</span>
                </div>
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">{item.summary}</p>
              {item.flags && <div className="text-[11px] text-ink-muted font-mono break-words"><span className="text-ink-secondary">Arguments:</span> {item.flags}</div>}
              <CliSnippet command={item.example} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
