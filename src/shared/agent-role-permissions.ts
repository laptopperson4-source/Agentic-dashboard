import type { AgentRole } from './types.ts';

const sharedTools = [
  'list_files', 'read_file', 'inspect_media',
  'web_search', 'open_web', 'watch_video',
  'list_skills', 'read_skill', 'read_skill_resource',
  'send_message', 'get_task_results', 'list_messages',
] as const;

const roleTools: Record<AgentRole, ReadonlySet<string>> = {
  architect: new Set(sharedTools),
  researcher: new Set(sharedTools),
  developer: new Set([...sharedTools, 'write_file', 'run_command', 'install_dependencies']),
  reviewer: new Set(sharedTools),
  tester: new Set([...sharedTools, 'run_command']),
  debugger: new Set([...sharedTools, 'run_command']),
  coordinator: new Set([...sharedTools, 'delegate_task', 'finalize_objective']),
};

/** Server-side allowlist. Project settings can further restrict tools, never expand this role boundary. */
export function isAgentToolAllowed(role: AgentRole, toolName: string): boolean {
  return roleTools[role].has(toolName);
}
