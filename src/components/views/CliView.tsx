import React, { useMemo, useState } from 'react';
import { Search, Terminal } from 'lucide-react';
import { CliSnippet, EmptyState, inputClass, SectionHeading, Select } from '../ui/Primitives';

interface CliCommandDoc {
  id: string;
  category:
    | 'Overview & setup'
    | 'Credentials'
    | 'Models'
    | 'Workforce & agents'
    | 'Agent logs'
    | 'Objectives & tasks'
    | 'Safety & approvals'
    | 'Usage, pricing & limits'
    | 'Activity & settings';
  command: string;
  summary: string;
  flags: string;
  example: string;
}

const CLI_COMMANDS: CliCommandDoc[] = [
  // Overview & setup
  {
    id: 'status',
    category: 'Overview & setup',
    command: 'agentic status',
    summary: 'Show runtime health, active/idle agent counts, task totals, token consumption, connected providers, log count, and vault backend. Alias: overview.',
    flags: '[--json] [--url <url>]',
    example: 'npm run agentic -- status',
  },
  {
    id: 'health',
    category: 'Overview & setup',
    command: 'agentic health',
    summary: 'Verify backend server availability and retrieve the current runtime timestamp.',
    flags: '[--json] [--url <url>]',
    example: 'npm run agentic -- health',
  },
  {
    id: 'setup-complete',
    category: 'Overview & setup',
    command: 'agentic setup complete',
    summary: 'Complete first-time workspace onboarding and configure initial concurrency and automation settings.',
    flags: '[--max-agents N] [--max-per-model N] [--auto-spawn bool] [--auto-role-switch bool] [--persistent-recovery bool] [--idle-retirement bool]',
    example: 'npm run agentic -- setup complete --max-agents 12 --auto-spawn true',
  },
  {
    id: 'setup-reset',
    category: 'Overview & setup',
    command: 'agentic setup reset',
    summary: 'Re-open the onboarding setup wizard in the web dashboard.',
    flags: '[--json]',
    example: 'npm run agentic -- setup reset',
  },

  // Credentials
  {
    id: 'cred-list',
    category: 'Credentials',
    command: 'agentic cred list',
    summary: 'List stored provider credentials with masked keys, status, priority, and provider type. Aliases: credential, credentials.',
    flags: '[--json]',
    example: 'npm run agentic -- cred list',
  },
  {
    id: 'cred-add',
    category: 'Credentials',
    command: 'agentic cred add',
    summary: 'Add an API key to the encrypted local vault (via prompt, stdin, or env variable) and verify/discover models automatically.',
    flags: '--provider <kind> --name <name> [--base-url <url>] [--priority N] [--no-verify] [--disabled] [--key-env VAR | --key-stdin | --key KEY]',
    example: 'npm run agentic -- cred add --provider google-gemini --name "Gemini Primary" --key-env GEMINI_API_KEY',
  },
  {
    id: 'cred-update',
    category: 'Credentials',
    command: 'agentic cred update <id>',
    summary: 'Update credential display name, routing priority, base URL, or rotate its API secret.',
    flags: '[--name <n>] [--priority N] [--base-url <url>] [--key-env VAR | --key-stdin]',
    example: 'npm run agentic -- cred update crd_abc123 --priority 1',
  },
  {
    id: 'cred-verify',
    category: 'Credentials',
    command: 'agentic cred verify <id>',
    summary: 'Test connectivity against the provider endpoint and register newly discovered models.',
    flags: '[--json]',
    example: 'npm run agentic -- cred verify crd_abc123',
  },
  {
    id: 'cred-toggle-delete',
    category: 'Credentials',
    command: 'agentic cred <enable|disable|delete> <id>',
    summary: 'Enable or disable routing for a credential, or permanently delete it from the vault.',
    flags: '[--json]',
    example: 'npm run agentic -- cred enable crd_abc123',
  },

  // Models
  {
    id: 'model-list',
    category: 'Models',
    command: 'agentic model list',
    summary: 'List all registered models, enabled state, provider, and display names. Alias: models.',
    flags: '[--json]',
    example: 'npm run agentic -- model list',
  },
  {
    id: 'model-discover',
    category: 'Models',
    command: 'agentic model discover',
    summary: 'Re-verify every enabled credential and import newly available models into the catalog.',
    flags: '[--json]',
    example: 'npm run agentic -- model discover',
  },
  {
    id: 'model-add',
    category: 'Models',
    command: 'agentic model add',
    summary: 'Register a custom or explicit model ID under an existing credential with capabilities and role routing preferences.',
    flags: '--credential <id> --provider <kind> --model <modelId> [--name <n>] [--caps a,b] [--roles a,b] [--context N] [--priority N] [--fallback <id>] [--disabled]',
    example: 'npm run agentic -- model add --credential crd_abc123 --provider google-gemini --model gemini-2.5-pro --roles architect,developer',
  },
  {
    id: 'model-update',
    category: 'Models',
    command: 'agentic model update <id>',
    summary: 'Modify model name, priority, capability tags, preferred agent roles, context window, or fallback target.',
    flags: '[--name <n>] [--priority N] [--caps a,b] [--roles a,b] [--context N] [--fallback <id|none>]',
    example: 'npm run agentic -- model update mdl_xyz789 --priority 5 --roles developer,tester',
  },
  {
    id: 'model-toggle-delete',
    category: 'Models',
    command: 'agentic model <enable|disable|delete> <id>',
    summary: 'Enable or disable a model for agent dispatch, or delete it from the registry.',
    flags: '[--json]',
    example: 'npm run agentic -- model disable mdl_xyz789',
  },

  // Workforce & agents
  {
    id: 'spawn',
    category: 'Workforce & agents',
    command: 'agentic spawn',
    summary: 'Spawn a new autonomous agent with a name, specialization role, and optional pinned model. Alias: agent spawn.',
    flags: '--name <name> --role <role> [--model <id>] [--status <st>] [--action <text>]',
    example: 'npm run agentic -- spawn --name dev-core --role developer',
  },
  {
    id: 'agent-list',
    category: 'Workforce & agents',
    command: 'agentic agent list',
    summary: 'List all spawned agents with role, live status, pause flag, and latest action. Alias: agents.',
    flags: '[--json]',
    example: 'npm run agentic -- agent list',
  },
  {
    id: 'agent-update',
    category: 'Workforce & agents',
    command: 'agentic agent update <id>',
    summary: 'Update an agent name, role, assigned model, status, or last reported action.',
    flags: '[--name <n>] [--role <r>] [--model <id|none>] [--status <s>] [--action <text>]',
    example: 'npm run agentic -- agent update agt_1234 --role reviewer',
  },
  {
    id: 'agent-lifecycle',
    category: 'Workforce & agents',
    command: 'agentic agent <pause|resume|retire|delete> <id>',
    summary: 'Pause or resume task execution for an agent, mark it retiring, or delete its instance.',
    flags: '[--json]',
    example: 'npm run agentic -- agent pause agt_1234',
  },

  // Agent logs
  {
    id: 'log-view',
    category: 'Agent logs',
    command: 'agentic log [agentId]',
    summary: 'Inspect timestamped agent thoughts, messages, tool calls, outputs, and errors. Use --follow to tail live SSE logs.',
    flags: '[--kind <k>] [--task <id>] [--search <q>] [--limit N] [--asc] [--follow]',
    example: 'npm run agentic -- log --follow --limit 30',
  },
  {
    id: 'log-add',
    category: 'Agent logs',
    command: 'agentic log add <agentId>',
    summary: 'Append a timestamped log entry to an agent transcript.',
    flags: '--kind <message|thought|action|tool|output|error|system> --summary <text> [--content <text>] [--task <id>]',
    example: 'npm run agentic -- log add agt_1234 --kind message --summary "Verified build output"',
  },
  {
    id: 'log-clear',
    category: 'Agent logs',
    command: 'agentic log clear [agentId]',
    summary: 'Clear recorded log entries for a single agent or across all agents.',
    flags: '[--json]',
    example: 'npm run agentic -- log clear',
  },

  // Objectives & tasks
  {
    id: 'objective',
    category: 'Objectives & tasks',
    command: 'agentic objective "<title>"',
    summary: 'Submit a project objective from the terminal, optionally decomposing it with a model or specifying manual tasks.',
    flags: '[--desc <text>] [--model <id>] [--task <text> ...]',
    example: 'npm run agentic -- objective "Add rate-limit retry metrics" --task "Update metrics calculator" --task "Add unit tests"',
  },
  {
    id: 'task-list',
    category: 'Objectives & tasks',
    command: 'agentic task list',
    summary: 'List queued, in-progress, blocked, completed, and failed tasks. Alias: tasks.',
    flags: '[--status <queued|in-progress|blocked|completed|failed>]',
    example: 'npm run agentic -- task list --status queued',
  },
  {
    id: 'task-add',
    category: 'Objectives & tasks',
    command: 'agentic task add',
    summary: 'Queue a task with optional objective linkage, required role, direct agent assignment, and dependency IDs.',
    flags: '--title <t> [--desc <d>] [--objective <id>] [--role <r>] [--agent <id>] [--dep <id> ...] [--status <s>]',
    example: 'npm run agentic -- task add --title "Audit API validation" --role reviewer',
  },
  {
    id: 'task-update',
    category: 'Objectives & tasks',
    command: 'agentic task update <id>',
    summary: 'Edit task title, description, status, assigned agent, required role, or recorded error text.',
    flags: '[--title <t>] [--desc <d>] [--status <s>] [--agent <id|none>] [--role <r|none>] [--error <e>]',
    example: 'npm run agentic -- task update tsk_5678 --role tester',
  },
  {
    id: 'task-ops',
    category: 'Objectives & tasks',
    command: 'agentic task <status|assign|delete> <id> [value]',
    summary: 'Set task status, assign or unassign an agent, or delete a task from the queue.',
    flags: 'status: <queued|in-progress|blocked|completed|failed> · assign: <agentId|none>',
    example: 'npm run agentic -- task status tsk_5678 queued',
  },

  // Safety & approvals
  {
    id: 'safety-get',
    category: 'Safety & approvals',
    command: 'agentic safety get',
    summary: 'Display the active approval mode and each project permission flag (reads, writes, commands, deps, git, destructive).',
    flags: '[--json]',
    example: 'npm run agentic -- safety get',
  },
  {
    id: 'safety-mode',
    category: 'Safety & approvals',
    command: 'agentic safety mode <mode>',
    summary: 'Set when agents must wait for user confirmation: always, destructive-only, or autonomous (no approval for destructive work).',
    flags: '<always|destructive-only|autonomous>',
    example: 'npm run agentic -- safety mode destructive-only',
  },
  {
    id: 'safety-set',
    category: 'Safety & approvals',
    command: 'agentic safety set <permission> <bool>',
    summary: 'Toggle an individual capability permission or destructive auto-execution flag.',
    flags: '<file-reads|file-writes|commands|deps|git|destructive> <true|false>',
    example: 'npm run agentic -- safety set commands true',
  },
  {
    id: 'approvals-list',
    category: 'Safety & approvals',
    command: 'agentic approvals list',
    summary: 'List agent actions awaiting user confirmation or recently resolved. Alias: approval.',
    flags: '[--pending] [--json]',
    example: 'npm run agentic -- approvals list --pending',
  },
  {
    id: 'approvals-decide',
    category: 'Safety & approvals',
    command: 'agentic approvals <approve|deny> <id>',
    summary: 'Approve or deny a pending agent workspace action so the paused agent can proceed or abort.',
    flags: '[--json]',
    example: 'npm run agentic -- approvals approve apr_123456',
  },

  // Usage, pricing & limits
  {
    id: 'usage',
    category: 'Usage, pricing & limits',
    command: 'agentic usage',
    summary: 'Summarize recorded token consumption, request volume, and USD cost grouped by provider, credential, model, agent, or task.',
    flags: '[--by provider|credential|model|agent|task]',
    example: 'npm run agentic -- usage --by model',
  },
  {
    id: 'pricing-list',
    category: 'Usage, pricing & limits',
    command: 'agentic pricing list',
    summary: 'Inspect configured per-million-token pricing tables and version history.',
    flags: '[--json]',
    example: 'npm run agentic -- pricing list',
  },
  {
    id: 'pricing-set',
    category: 'Usage, pricing & limits',
    command: 'agentic pricing set',
    summary: 'Create a new versioned USD pricing entry for a provider and model ID.',
    flags: '--provider <kind> --model <modelId> --input <usd> --output <usd> [--cached <usd>] --source <note>',
    example: 'npm run agentic -- pricing set --provider google-gemini --model gemini-2.5-flash --input 0.15 --output 0.60 --source "Google AI pricing"',
  },
  {
    id: 'limits-set',
    category: 'Usage, pricing & limits',
    command: 'agentic limits set',
    summary: 'Set or clear daily USD, monthly USD, daily token caps, and alert threshold percentage.',
    flags: '[--daily-usd <n|none>] [--monthly-usd <n|none>] [--daily-tokens <n|none>] [--alert-pct N]',
    example: 'npm run agentic -- limits set --daily-usd 10 --alert-pct 80',
  },

  // Activity & settings
  {
    id: 'activity-list',
    category: 'Activity & settings',
    command: 'agentic activity',
    summary: 'Query operational audit events filtered by type, provider, agent, model, task, or search phrase.',
    flags: '[--type <t>] [--provider <p>] [--agent <id>] [--model <m>] [--task <id>] [--search <q>] [--limit N]',
    example: 'npm run agentic -- activity --limit 25',
  },
  {
    id: 'activity-clear',
    category: 'Activity & settings',
    command: 'agentic activity clear',
    summary: 'Clear the stored operational activity event log.',
    flags: '[--json]',
    example: 'npm run agentic -- activity clear',
  },
  {
    id: 'settings-get',
    category: 'Activity & settings',
    command: 'agentic settings get [dot.path]',
    summary: 'Print the complete runtime settings object or inspect a single dot-delimited setting path.',
    flags: '[dot.path] [--json]',
    example: 'npm run agentic -- settings get runtime.maxConcurrentAgents',
  },
  {
    id: 'settings-set',
    category: 'Activity & settings',
    command: 'agentic settings set <dot.path> <value>',
    summary: 'Update any setting by dot-path or pass a full JSON patch object via --json.',
    flags: '<dot.path> <value> | --json \'<object>\'',
    example: 'npm run agentic -- settings set runtime.maxConcurrentAgents 8',
  },
];

const CATEGORIES = [
  'All categories',
  'Overview & setup',
  'Credentials',
  'Models',
  'Workforce & agents',
  'Agent logs',
  'Objectives & tasks',
  'Safety & approvals',
  'Usage, pricing & limits',
  'Activity & settings',
] as const;

export const CliView: React.FC = () => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('All categories');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return CLI_COMMANDS.filter((item) => {
      if (category !== 'All categories' && item.category !== category) return false;
      if (!q) return true;
      const hay = `${item.command} ${item.summary} ${item.flags} ${item.category} ${item.example}`.toLowerCase();
      return hay.includes(q);
    });
  }, [search, category]);

  return (
    <div className="space-y-6">
      <SectionHeading
        title="CLI command reference"
        description="Reference for the supported Agentic Systems terminal commands, including runtime status, providers, models, agents, tasks, safety approvals, usage, and activity."
      />

      {/* Quick invocation bar */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <CliSnippet label="Run" command="npm run agentic -- <command>" />
        <CliSnippet label="Custom URL" command="npm run agentic -- --url http://127.0.0.1:7331 status" />
      </div>

      {/* Global flags strip */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 bg-panel border border-border-subtle rounded-lg text-xs text-ink-secondary">
        <div className="flex items-center gap-2 text-ink-primary font-medium">
          <Terminal className="w-3.5 h-3.5 text-accent-hover shrink-0" aria-hidden="true" />
          <span>Global flags</span>
        </div>
        <div>
          <code className="font-mono text-ink-primary">--url &lt;url&gt;</code>{' '}
          <span>Override server base URL (defaults to AGENTIC_URL or :7331)</span>
        </div>
        <div>
          <code className="font-mono text-ink-primary">--json</code>{' '}
          <span>Emit structured JSON for scripting</span>
        </div>
        <div>
          <code className="font-mono text-ink-primary">--help</code>{' '}
          <span>Print usage summary</span>
        </div>
      </div>

      {/* Search and Category Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search CLI commands"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter commands, flags, or descriptions..."
            className={`${inputClass} pl-8`}
          />
        </div>
        <div className="w-full sm:w-60 shrink-0">
          <Select
            ariaLabel="Filter CLI commands by category"
            value={category}
            onChange={setCategory}
            options={CATEGORIES.map((c) => ({ value: c, label: c }))}
          />
        </div>
        <div className="text-xs font-mono tabular-nums text-ink-muted shrink-0">
          {filtered.length} / {CLI_COMMANDS.length} commands
        </div>
      </div>

      {/* Commands Table / List */}
      {filtered.length === 0 ? (
        <EmptyState
          title="No matching CLI commands"
          description="Try clearing the search query or selecting All categories to inspect every available command."
        />
      ) : (
        <div className="bg-panel border border-border-subtle rounded-lg divide-y divide-border-subtle">
          {filtered.map((item) => (
            <div key={item.id} className="p-4 sm:p-5 space-y-2.5">
              <div className="flex flex-col md:flex-row md:items-baseline justify-between gap-2">
                <code className="font-mono text-sm font-medium text-ink-primary break-all">
                  {item.command}
                </code>
                <span className="text-[11px] font-medium text-ink-secondary shrink-0">
                  {item.category}
                </span>
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">{item.summary}</p>
              <div className="text-[11px] text-ink-muted font-mono break-words">
                <span className="text-ink-secondary">Options:</span> {item.flags}
              </div>
              <CliSnippet command={item.example} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
